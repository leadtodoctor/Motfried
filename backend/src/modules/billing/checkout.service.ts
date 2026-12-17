import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, IsNull, Repository } from 'typeorm';
import { Company, CompanyStatus } from '../companies/entities/company.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { PlanPrice } from '../plan-prices/entities/plan-price.entity';
import { Subscription, SubscriptionStatus } from '../subscriptions/entities/subscription.entity';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { StripeGateway } from './providers/stripe.gateway';
import { PaymobGateway } from './providers/paymob.gateway';
import { StartCheckoutDto } from './dto/start-checkout.dto';

export interface CheckoutResult {
  provider: 'stripe' | 'paymob';
  /** Hosted payment page the browser is sent to. */
  url: string;
}

/**
 * Starts a hosted card payment. Nothing the browser sends decides money or access: the amount, currency and
 * interval always come from the plan price row, the company from the verified principal, and the subscription
 * is only activated later by a signed provider callback.
 */
@Injectable()
export class CheckoutService {
  constructor(
    @InjectRepository(PlanPrice) private readonly prices: Repository<PlanPrice>,
    @InjectRepository(Subscription) private readonly subs: Repository<Subscription>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Company) private readonly companies: Repository<Company>,
    private readonly stripe: StripeGateway,
    private readonly paymob: PaymobGateway,
    private readonly config: ConfigService,
  ) {}

  async start(companyId: string, user: TenantPrincipal, dto: StartCheckoutDto): Promise<CheckoutResult> {
    const price = await this.prices.findOne({ where: { id: dto.plan_price_id }, relations: ['plan'] });
    if (!price || !price.is_active || !price.plan?.is_active || (price.plan.company_id && price.plan.company_id !== companyId)) {
      throw new BadRequestException({ message: 'هذه الباقة غير متاحة حاليًا', code: 'PLAN_NOT_AVAILABLE' });
    }
    if (price.plan.is_trial) throw new BadRequestException({ message: 'الباقة التجريبية لا تُجدَّد؛ اختر إحدى الباقات المدفوعة', code: 'TRIAL_NOT_RENEWABLE' });

    const company = await this.companies.findOne({ where: { id: companyId } });
    if (!company) throw new BadRequestException({ message: 'الشركة غير موجودة', code: 'COMPANY_NOT_FOUND' });
    if (company.status === CompanyStatus.SUSPENDED || company.status === CompanyStatus.INACTIVE) {
      throw new ForbiddenException({ message: 'حساب الشركة متوقف. تواصل مع الدعم.', code: 'COMPANY_SUSPENDED' });
    }

    if (dto.provider === 'stripe' && !this.stripe.isEnabled()) {
      throw new ServiceUnavailableException({ message: 'الدفع عبر Stripe غير متاح حاليًا', code: 'PAYMENT_METHOD_UNAVAILABLE' });
    }
    if (dto.provider === 'paymob' && !this.paymob.isEnabled()) {
      throw new ServiceUnavailableException({ message: 'الدفع عبر Paymob غير متاح حاليًا', code: 'PAYMENT_METHOD_UNAVAILABLE' });
    }

    // A subscription that is active with no end date (the founding company's) never needs paying for, and a payment
    // would overwrite it with a dated one.
    const open = await this.subs.findOne({ where: { company_id: companyId, status: SubscriptionStatus.ACTIVE, current_period_end: IsNull() } });
    if (open && !open.current_period_end && open.status === SubscriptionStatus.ACTIVE) {
      throw new ConflictException({ message: 'اشتراك شركتك فعّال ولا يحتاج إلى دفع', code: 'NO_PAYMENT_NEEDED' });
    }

    const subscription = await this.subscriptionFor(companyId, price);

    if (dto.provider === 'stripe') {
      const url = await this.stripe.createSubscriptionCheckout({
        subscriptionId: subscription.id,
        planPriceId: price.id,
        companyId,
        planName: price.plan.name,
        amount: Number(price.amount),
        currency: price.currency,
        interval: price.interval as 'month' | 'year',
        email: user.email,
        successUrl: `${this.webBase()}/billing?checkout=success&provider=stripe&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${this.webBase()}/billing?checkout=cancelled&provider=stripe`,
      });
      return { provider: 'stripe', url };
    }

    return this.startPaymob(companyId, company, user, price, subscription);
  }

  private async startPaymob(
    companyId: string,
    company: Company,
    user: TenantPrincipal,
    price: PlanPrice,
    subscription: Subscription,
  ): Promise<CheckoutResult> {
    const notificationUrl = this.paymob.notificationUrl();
    if (!notificationUrl) {
      throw new ServiceUnavailableException({ message: 'إعداد Paymob غير مكتمل', code: 'PAYMENT_NOT_CONFIGURED' });
    }

    // The row exists before the customer can pay, so the signed callback always has something to match.
    const payment = await this.payments.save(
      this.payments.create({
        subscription_id: subscription.id,
        provider: 'paymob',
        amount: price.amount,
        currency: price.currency,
        status: PaymentStatus.PENDING,
        idempotency_key: `paymob:${randomUUID()}`,
      }),
    );

    try {
      const amountCents = Math.round(Number(price.amount) * 100);
      const intention = await this.paymob.createIntention({
        amountCents,
        currency: price.currency,
        items: [{ name: price.plan?.name ?? 'اشتراك', amount: amountCents, description: `${price.interval}`, quantity: 1 }],
        billingData: this.billingData(company, user, price.currency),
        specialReference: payment.id,
        notificationUrl,
        redirectionUrl: `${this.webBase()}/billing?checkout=success&provider=paymob`,
      });

      payment.provider_payment_id = intention.intentionOrderId;
      payment.provider_invoice_id = intention.id;
      await this.payments.save(payment);

      return { provider: 'paymob', url: this.paymob.checkoutUrl(intention.clientSecret) };
    } catch (error) {
      // The customer never received a payment page, so this row is noise; remove it.
      await this.payments.delete({ id: payment.id }).catch(() => undefined);
      throw error;
    }
  }

  /**
   * One current subscription per company. A subscription already managed by Stripe is never reused for a
   * second provider subscription (a later Stripe event must not cancel the new one); a fresh row is created.
   * A lapsed or canceled subscription without Stripe history is reused, so paying simply reactivates it.
   */
  private async subscriptionFor(companyId: string, price: PlanPrice): Promise<Subscription> {
    const latest = await this.subs.findOne({
      where: { company_id: companyId },
      order: { created_at: 'DESC' },
      relations: ['provider_refs'],
    });

    if (latest) this.assertNotManagedByStripe(latest);

    const hasStripeHistory = !!latest?.provider_refs?.some((ref) => ref.provider === 'stripe');
    if (latest && !hasStripeHistory) {
      if (latest.plan_price_id !== price.id) {
        latest.plan_price_id = price.id;
        return this.subs.save(latest);
      }
      return latest;
    }

    return this.subs.save(
      this.subs.create({
        company_id: companyId,
        plan_price_id: price.id,
        status: SubscriptionStatus.INCOMPLETE,
        starts_at: new Date(),
        current_period_start: new Date(),
      }),
    );
  }

  /**
   * An active Stripe subscription renews by itself. Starting another checkout would charge twice, so the
   * company must first cancel the renewal (which calls Stripe) and then switch or resubscribe.
   */
  private assertNotManagedByStripe(subscription: Subscription): void {
    const managed =
      !subscription.cancel_at_period_end &&
      [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING, SubscriptionStatus.PAST_DUE, SubscriptionStatus.UNPAID].includes(subscription.status) &&
      !!subscription.provider_refs?.some((ref) => ref.provider === 'stripe' && ref.provider_subscription_id);
    if (managed) {
      throw new ConflictException({
        message: 'يتجدد اشتراكك تلقائيًا عبر Stripe. لتغيير الباقة أو طريقة الدفع ألغِ التجديد أولًا من الصفحة نفسها.',
        code: 'STRIPE_MANAGED',
      });
    }
  }

  /** Server-side return origin, never anything the browser sent. */
  private webBase(): string {
    const raw = (this.config.get<string>('PUBLIC_BASE_URL') || this.config.get<string>('FRONTEND_URL') || 'http://localhost:3002').trim();
    return raw.replace(/\/+$/, '');
  }

  private billingData(company: Company, user: TenantPrincipal, currency: string): Record<string, string> {
    const parts = (user.name || 'Customer').trim().split(/\s+/);
    const first = parts.shift() || 'Customer';
    const last = parts.join(' ') || 'Company';
    return {
      first_name: first.slice(0, 50),
      last_name: last.slice(0, 50),
      email: user.email,
      phone_number: this.normalizePhone(company.phone_whatsapp || company.phone_telephone),
      street: (company.address || 'NA').slice(0, 120),
      building: 'NA',
      floor: 'NA',
      apartment: 'NA',
      city: 'Cairo',
      state: 'Cairo',
      postal_code: 'NA',
      country: this.countryFor(currency),
    };
  }

  /** Paymob wants an international number; Egyptian local numbers are the common case here. */
  private normalizePhone(raw: string | null | undefined): string {
    const value = (raw ?? '').replace(/[^\d+]/g, '');
    if (!value) return '+201000000000';
    if (value.startsWith('+')) return value;
    if (value.startsWith('00')) return `+${value.slice(2)}`;
    if (value.startsWith('0')) return `+20${value.slice(1)}`;
    return `+${value}`;
  }

  private countryFor(currency: string): string {
    return ({ EGP: 'EGY', SAR: 'SAU', AED: 'ARE', USD: 'USA' } as Record<string, string>)[currency?.toUpperCase()] ?? 'EGY';
  }
}

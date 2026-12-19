import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Subscription, SubscriptionStatus } from './entities/subscription.entity';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';
import { ExtendSubscriptionDto } from './dto/extend-subscription.dto';
import { AssignPlanDto } from './dto/assign-plan.dto';
import { addDuration, EXTENSION_LIMITS } from './subscription-extension';
import { Company } from '../companies/entities/company.entity';
import { PlanPrice } from '../plan-prices/entities/plan-price.entity';
import { Plan } from '../plans/entities/plan.entity';
import { StripeGateway } from '../billing/providers/stripe.gateway';

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    @InjectRepository(Subscription)
    private readonly repo: Repository<Subscription>,
    private readonly stripe: StripeGateway,
  ) {}

  /** Platform-admin only at the controller: a tenant must never write its own entitlement. */
  async create(dto: CreateSubscriptionDto) {
    if (!dto.starts_at) {
      dto.starts_at = new Date().toISOString();
    }
    const sub = this.repo.create(dto);
    return this.repo.save(sub);
  }

  async findAll(companyId?: string) {
    const where = companyId ? { company_id: companyId } : {};
    return this.repo.find({
      where,
      relations: ['company', 'plan_price', 'plan_price.plan', 'payments', 'provider_refs'],
      order: { created_at: 'DESC' },
    });
  }

  async findOne(id: string, companyId?: string) {
    const sub = await this.repo.findOne({
      where: companyId ? { id, company_id: companyId } : { id },
      relations: ['company', 'plan_price', 'plan_price.plan', 'payments', 'provider_refs'],
    });
    if (!sub) throw new NotFoundException(`Subscription ${id} not found`);
    return sub;
  }

  /** The latest subscription that is not fully dead (canceled/expired). */
  async findCurrentByCompany(companyId: string) {
    return this.repo.findOne({
      where: {
        company_id: companyId,
        status: In([
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.TRIALING,
          SubscriptionStatus.PAST_DUE,
          SubscriptionStatus.UNPAID,
          SubscriptionStatus.INCOMPLETE,
        ]),
      },
      relations: ['plan_price', 'plan_price.plan'],
      order: { created_at: 'DESC' },
    });
  }

  async update(id: string, dto: UpdateSubscriptionDto) {
    await this.findOne(id);
    const { company_id: _ignored, ...changes } = dto as any;
    await this.repo.update(id, changes);
    return this.findOne(id);
  }

  /**
   * Cancels the renewal locally and, when Stripe manages the subscription, at the provider too. The provider
   * call happens first: if Stripe cannot be reached the local row stays untouched, so the screen never claims
   * a renewal was stopped while Stripe keeps charging.
   */
  async cancel(id: string, atPeriodEnd: boolean = true, companyId?: string) {
    const sub = await this.findOne(id, companyId);

    const stripeRef = (sub.provider_refs ?? [])
      .filter((ref) => ref.provider === 'stripe' && ref.provider_subscription_id)
      .sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0];
    if (stripeRef) await this.stripe.cancelSubscription(stripeRef.provider_subscription_id, atPeriodEnd);

    if (atPeriodEnd) {
      sub.cancel_at_period_end = true;
    } else {
      sub.status = SubscriptionStatus.CANCELED;
      sub.canceled_at = new Date();
    }
    return this.repo.save(sub);
  }

  /**
   * A platform admin grants a company more time by hand, for any duration up to 10 years. A subscription that is still
   * running is extended from its end (no lost days); a lapsed one restarts today. A company that has never had a
   * subscription needs a plan price to start on. Not for the founding company's open-ended subscription (nothing to
   * extend: dating it would end it), nor for one Stripe renews by itself (its next renewal would overwrite the date).
   */
  async extend(companyId: string, dto: ExtendSubscriptionDto, adminId: string) {
    if (dto.amount > EXTENSION_LIMITS[dto.unit]) {
      throw new BadRequestException({ message: 'المدة أطول من الحد المسموح (10 سنين)', code: 'EXTENSION_TOO_LONG' });
    }
    const saved = await this.repo.manager.transaction(async (m) => {
      const company = await m.findOne(Company, { where: { id: companyId } });
      if (!company) throw new NotFoundException(`Company ${companyId} not found`);

      let sub = await m.findOne(Subscription, { where: { company_id: companyId }, order: { created_at: 'DESC' }, lock: { mode: 'pessimistic_write' } });
      const now = new Date();

      if (sub) {
        if (sub.status === SubscriptionStatus.ACTIVE && !sub.current_period_end) {
          throw new ConflictException({ message: 'اشتراك الشركة فعّال ولا يحتاج إلى تمديد', code: 'NO_EXTENSION_NEEDED' });
        }
        const refs = await m.findOne(Subscription, { where: { id: sub.id }, relations: ['provider_refs'] });
        const renewsByStripe =
          !sub.cancel_at_period_end &&
          [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING, SubscriptionStatus.PAST_DUE, SubscriptionStatus.UNPAID].includes(sub.status) &&
          !!refs?.provider_refs?.some((ref) => ref.provider === 'stripe' && ref.provider_subscription_id);
        if (renewsByStripe) {
          throw new ConflictException({ message: 'يتجدد هذا الاشتراك تلقائيًا عبر Stripe؛ ألغِ التجديد أولًا ثم مدّده.', code: 'STRIPE_MANAGED' });
        }
      } else {
        if (!dto.plan_price_id) {
          throw new BadRequestException({ message: 'لا يوجد اشتراك للشركة. اختر باقة للبدء.', code: 'PLAN_REQUIRED' });
        }
        const price = await m.findOne(PlanPrice, { where: { id: dto.plan_price_id } });
        if (!price) throw new BadRequestException({ message: 'الباقة غير موجودة', code: 'PLAN_NOT_FOUND' });
        sub = m.create(Subscription, { company_id: companyId, plan_price_id: price.id, status: SubscriptionStatus.INCOMPLETE, starts_at: now });
      }

      const running =
        (sub.status === SubscriptionStatus.ACTIVE || sub.status === SubscriptionStatus.TRIALING) &&
        !!sub.current_period_end &&
        sub.current_period_end.getTime() > now.getTime();
      const start = running ? sub.current_period_end : now;

      sub.status = SubscriptionStatus.ACTIVE;
      if (!running || !sub.current_period_start) sub.current_period_start = start;
      sub.current_period_end = addDuration(start, dto.amount, dto.unit);
      sub.cancel_at_period_end = false;
      sub.canceled_at = null;
      return m.save(Subscription, sub);
    });
    this.logger.log(`Admin ${adminId} extended company ${companyId} by ${dto.amount} ${dto.unit} until ${saved.current_period_end.toISOString()}${dto.note ? ` (${dto.note})` : ''}`);
    return saved;
  }

  /**
   * A platform admin puts a company on a plan by hand: from today it is on that plan for exactly the time given (the
   * time it has left is replaced, not added to). Its latest subscription is reused when it is already on that plan;
   * otherwise a new one starts and every other live one is closed, so the entitlement reads the plan just set. Not
   * for a subscription Stripe renews by itself (its next renewal would overwrite the plan and date).
   */
  async assignPlan(companyId: string, dto: AssignPlanDto, adminId: string) {
    if (dto.amount > EXTENSION_LIMITS[dto.unit]) {
      throw new BadRequestException({ message: 'المدة أطول من الحد المسموح (10 سنوات)', code: 'EXTENSION_TOO_LONG' });
    }
    const saved = await this.repo.manager.transaction(async (m) => {
      const company = await m.findOne(Company, { where: { id: companyId } });
      if (!company) throw new NotFoundException(`Company ${companyId} not found`);
      const price = await m.findOne(PlanPrice, { where: { id: dto.plan_price_id } });
      if (!price) throw new BadRequestException({ message: 'الباقة غير موجودة', code: 'PLAN_NOT_FOUND' });
      const plan = await m.findOne(Plan, { where: { id: price.plan_id } });
      if (plan?.company_id && plan.company_id !== companyId) {
        throw new BadRequestException({ message: 'هذه الباقة مخصصة لشركة أخرى', code: 'PLAN_OF_OTHER_COMPANY' });
      }

      const subs = await m.find(Subscription, { where: { company_id: companyId }, order: { created_at: 'DESC' }, lock: { mode: 'pessimistic_write' } });
      const live = subs.filter((s) => ![SubscriptionStatus.CANCELED, SubscriptionStatus.EXPIRED].includes(s.status));
      const renewable = live.filter((s) => !s.cancel_at_period_end && s.status !== SubscriptionStatus.INCOMPLETE);
      const withRefs = renewable.length ? await m.find(Subscription, { where: { id: In(renewable.map((s) => s.id)) }, relations: ['provider_refs'] }) : [];
      const stripeRenewing = withRefs.some((s) => (s.provider_refs ?? []).some((ref) => ref.provider === 'stripe' && ref.provider_subscription_id));
      if (stripeRenewing) {
        throw new ConflictException({ message: 'يتجدد اشتراك هذه الشركة تلقائيًا عبر Stripe؛ ألغِ التجديد أولًا ثم عيّن الباقة.', code: 'STRIPE_MANAGED' });
      }

      const now = new Date();
      const latest = subs[0];
      const sub = latest && latest.plan_price_id === price.id ? latest : m.create(Subscription, { company_id: companyId, plan_price_id: price.id, starts_at: now });
      for (const other of live) {
        if (other === sub) continue;
        other.status = SubscriptionStatus.CANCELED;
        other.canceled_at = now;
        other.cancel_at_period_end = false;
        await m.save(Subscription, other);
      }
      sub.status = SubscriptionStatus.ACTIVE;
      sub.current_period_start = now;
      sub.current_period_end = addDuration(now, dto.amount, dto.unit);
      sub.trial_ends_at = null;
      sub.cancel_at_period_end = false;
      sub.canceled_at = null;
      return m.save(Subscription, sub);
    });
    this.logger.log(`Admin ${adminId} put company ${companyId} on plan price ${dto.plan_price_id} for ${dto.amount} ${dto.unit} until ${saved.current_period_end.toISOString()}${dto.note ? ` (${dto.note})` : ''}`);
    return saved;
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.repo.delete(id);
    return { message: 'Subscription deleted' };
  }
}

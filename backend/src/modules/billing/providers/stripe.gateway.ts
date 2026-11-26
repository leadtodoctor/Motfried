import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { configuredSecret } from '../../../common/config/secrets';

export interface StripeCheckoutInput {
  subscriptionId: string;
  planPriceId: string;
  companyId: string;
  planName: string;
  amount: number;
  currency: string;
  interval: 'month' | 'year';
  email?: string;
  successUrl: string;
  cancelUrl: string;
}

/**
 * Thin wrapper around the Stripe SDK, kept separate so checkout logic can be unit-tested without the SDK
 * and so the secret key is read from the environment in exactly one place. Stripe Checkout is used in
 * subscription mode: the card is stored by Stripe and renewals are charged automatically.
 */
@Injectable()
export class StripeGateway {
  private readonly logger = new Logger(StripeGateway.name);
  private client?: Stripe;

  constructor(private readonly config: ConfigService) {}

  private secretKey(): string | undefined {
    return configuredSecret(this.config.get<string>('STRIPE_SECRET_KEY'));
  }

  /** Both keys are required: without the webhook secret a successful payment could never activate access. */
  isEnabled(): boolean {
    return !!this.secretKey() && !!configuredSecret(this.config.get<string>('STRIPE_WEBHOOK_SECRET'));
  }

  private stripe(): Stripe {
    const key = this.secretKey();
    if (!key) throw new BadGatewayException({ message: 'إعداد Stripe غير مكتمل', code: 'PAYMENT_NOT_CONFIGURED' });
    return (this.client ??= new Stripe(key));
  }

  async createSubscriptionCheckout(input: StripeCheckoutInput): Promise<string> {
    const amount = Math.round(Number(input.amount) * 100);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadGatewayException({ message: 'سعر الباقة غير صالح', code: 'INVALID_PRICE' });
    }

    try {
      const session = await this.stripe().checkout.sessions.create({
        mode: 'subscription',
        client_reference_id: input.subscriptionId,
        customer_email: input.email || undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: amount,
              recurring: { interval: input.interval },
              product_data: { name: input.planName },
            },
          },
        ],
        subscription_data: {
          metadata: {
            subscription_id: input.subscriptionId,
            company_id: input.companyId,
            plan_price_id: input.planPriceId,
          },
        },
        metadata: {
          subscription_id: input.subscriptionId,
          company_id: input.companyId,
          plan_price_id: input.planPriceId,
        },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        billing_address_collection: 'auto',
        locale: 'auto',
      });

      if (!session.url) throw new Error('Stripe returned a checkout session without a URL');
      return session.url;
    } catch (error: any) {
      // Never surface provider internals (or keys) to the browser; the log keeps the diagnosis.
      this.logger.error(`Stripe checkout failed for company ${input.companyId}: ${error?.message ?? error}`);
      throw new BadGatewayException({
        message: 'تعذّر بدء الدفع بالبطاقة. حاول مرة أخرى أو اختر طريقة دفع أخرى.',
        code: 'PAYMENT_PROVIDER_ERROR',
      });
    }
  }

  /** Cancels at the end of the paid period, or immediately when `atPeriodEnd` is false. */
  async cancelSubscription(providerSubscriptionId: string, atPeriodEnd: boolean): Promise<void> {
    try {
      if (atPeriodEnd) {
        await this.stripe().subscriptions.update(providerSubscriptionId, { cancel_at_period_end: true });
      } else {
        await this.stripe().subscriptions.cancel(providerSubscriptionId);
      }
    } catch (error: any) {
      this.logger.error(`Stripe cancellation failed for ${providerSubscriptionId}: ${error?.message ?? error}`);
      throw new BadGatewayException({
        message: 'تعذّر إلغاء الاشتراك في Stripe. حاول مرة أخرى أو تواصل مع الدعم.',
        code: 'PAYMENT_PROVIDER_ERROR',
      });
    }
  }
}

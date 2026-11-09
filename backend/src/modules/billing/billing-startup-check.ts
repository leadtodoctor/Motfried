import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlanPrice } from '../plan-prices/entities/plan-price.entity';
import { StripeGateway } from './providers/stripe.gateway';
import { PaymobGateway } from './providers/paymob.gateway';
import { ConfigService } from '@nestjs/config';

/**
 * On startup, checks that the platform has at least one active plan price and at least
 * one enabled payment provider. A misconfigured or empty billing setup fails silently
 * at runtime otherwise — the dashboard shows no plans and every checkout returns
 * PLAN_NOT_AVAILABLE or PAYMENT_METHOD_UNAVAILABLE. Loud warnings here make the root
 * cause visible in the first deploy log.
 */
@Injectable()
export class BillingStartupCheck implements OnModuleInit {
  private readonly logger = new Logger(BillingStartupCheck.name);

  constructor(
    @InjectRepository(PlanPrice) private readonly prices: Repository<PlanPrice>,
    private readonly stripe: StripeGateway,
    private readonly paymob: PaymobGateway,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    try {
      const activeCount = await this.prices.count({
        where: { is_active: true },
      });
      if (activeCount === 0) {
        this.logger.warn(
          '⚠️  BILLING: No active plan prices exist. Create at least one active plan + price via POST /plans and POST /plan-prices, or run the SeedDefaultPlans migration. Without a price, every checkout will return PLAN_NOT_AVAILABLE.',
        );
      } else {
        this.logger.log(`Billing: ${activeCount} active plan price(s) found.`);
      }
    } catch (err: any) {
      this.logger.warn(`Billing: Could not check plan prices (${err?.message ?? err}). Is the database reachable?`);
    }

    const stripeOk = this.stripe.isEnabled();
    const paymobOk = this.paymob.isEnabled();
    const instapayConfigured = !!(
      this.config.get<string>('INSTAPAY_ADDRESS')?.trim()?.length
    );

    const enabled: string[] = [];
    if (stripeOk) enabled.push('Stripe');
    if (paymobOk) enabled.push('Paymob');
    if (instapayConfigured) enabled.push('InstaPay (manual)');

    if (enabled.length === 0) {
      this.logger.warn(
        '⚠️  BILLING: No payment provider is configured. Set STRIPE_SECRET_KEY+STRIPE_WEBHOOK_SECRET, or PAYMOB_SECRET_KEY+PAYMOB_PUBLIC_KEY+PAYMOB_INTEGRATION_ID+PAYMOB_HMAC_SECRET+API_BASE_URL, or at least INSTAPAY_ADDRESS for manual payments. Every checkout will return a "not available" error.',
      );
    } else {
      this.logger.log(`Billing: Payment providers ready → ${enabled.join(', ')}`);
    }
  }
}
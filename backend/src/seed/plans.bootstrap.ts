import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

const DEFAULT_TRIAL_DAYS = 7;
const MAX_TRIAL_DAYS = 90;

/** TRIAL_DAYS as the sign-up reads it (0 = no trials). */
export function trialDaysFrom(raw: string | undefined): number {
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_TRIAL_DAYS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, MAX_TRIAL_DAYS) : DEFAULT_TRIAL_DAYS;
}

/**
 * Keeps sign-up's free trial working on an emptied database.
 *
 * The trial is a subscription on the cheapest active monthly price, so with no plans a new company got no subscription
 * and landed on the payment page. On start this puts the default plans back when the catalogue is completely empty
 * (the platform admin edits or hides them from /platform/plans), then gives the trial to any company that signed up
 * within the trial window and still has no subscription at all.
 */
@Injectable()
export class PlansBootstrap implements OnModuleInit {
  private readonly logger = new Logger(PlansBootstrap.name);

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async onModuleInit() {
    try {
      await this.run(process.env);
    } catch (e: any) {
      this.logger.error(`Plans bootstrap failed: ${e?.message ?? e}`);
    }
  }

  async run(env: Record<string, string | undefined>): Promise<{ seeded: boolean; trials: number }> {
    const [{ n }] = await this.ds.query('SELECT COUNT(*) AS n FROM plans');
    let seeded = false;
    if (!Number(n)) {
      const now = new Date();
      const month = randomUUID();
      const year = randomUUID();
      await this.ds.query(
        `INSERT INTO plans (id, name, slug, description, is_active, created_at, updated_at) VALUES
          (?, 'Pro Business', 'pro-business', 'Full CRM with lead distribution, call tracking and reports', 1, ?, ?),
          (?, 'Pro Business Annual', 'pro-business-annual', 'Annual plan — full CRM with lead distribution, call tracking and reports', 1, ?, ?)`,
        [month, now, now, year, now, now],
      );
      await this.ds.query(
        `INSERT INTO plan_prices (id, plan_id, amount, currency, \`interval\`, is_active, created_at, updated_at) VALUES
          (?, ?, 299.00, 'EGP', 'month', 1, ?, ?),
          (?, ?, 2499.00, 'EGP', 'year', 1, ?, ?)`,
        [randomUUID(), month, now, now, randomUUID(), year, now, now],
      );
      seeded = true;
      this.logger.log('No plans existed: the default plans were added (edit them from /platform/plans).');
    }

    const days = trialDaysFrom(env.TRIAL_DAYS);
    if (!days) return { seeded, trials: 0 };
    const [price] = await this.ds.query(
      `SELECT pp.id FROM plan_prices pp JOIN plans p ON p.id = pp.plan_id
        WHERE pp.is_active = 1 AND p.is_active = 1 AND p.company_id IS NULL AND pp.\`interval\` = 'month' ORDER BY pp.amount ASC LIMIT 1`,
    );
    if (!price) return { seeded, trials: 0 };
    const companies: { id: string; created_at: Date }[] = await this.ds.query(
      `SELECT c.id, c.created_at FROM companies c
        WHERE c.created_at > (NOW() - INTERVAL ? DAY)
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.company_id = c.id)`,
      [days],
    );
    for (const c of companies) {
      const start = new Date(c.created_at);
      const end = new Date(start.getTime() + days * 864e5);
      await this.ds.query(
        `INSERT INTO subscriptions (id, company_id, plan_price_id, status, starts_at, current_period_start, current_period_end, trial_ends_at, cancel_at_period_end, created_at, updated_at)
          VALUES (?, ?, ?, 'trialing', ?, ?, ?, ?, 0, NOW(), NOW())`,
        [randomUUID(), c.id, price.id, start, start, end, end],
      );
    }
    if (companies.length) this.logger.log(`Gave the free trial to ${companies.length} recent compan${companies.length === 1 ? 'y' : 'ies'} that had no subscription.`);
    return { seeded, trials: companies.length };
  }
}

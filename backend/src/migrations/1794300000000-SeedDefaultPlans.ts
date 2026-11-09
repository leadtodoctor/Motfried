import { MigrationInterface, QueryRunner } from 'typeorm';
import { randomUUID } from 'crypto';

/**
 * Inserts the default SaaS plans and prices so the pricing catalogue is never empty in
 * production. Uses INSERT IGNORE so it is safe to run on every deployment.
 */
export class SeedDefaultPlans1794300000000 implements MigrationInterface {
  name = 'SeedDefaultPlans1794300000000';

  public async up(q: QueryRunner): Promise<void> {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

    // Plans ----------------------------------------------------------------
    const monthlyId = randomUUID();
    const yearlyId = randomUUID();

    await q.query(`INSERT IGNORE INTO plans (id, name, slug, description, is_active, created_at, updated_at) VALUES
      (?, 'Pro Business', 'pro-business', 'Full CRM with lead distribution, call tracking and reports', 1, ?, ?),
      (?, 'Pro Business Annual', 'pro-business-annual', 'Annual plan — full CRM with lead distribution, call tracking and reports', 1, ?, ?)`,
      [monthlyId, now, now, yearlyId, now, now],
    );

    // Prices (idempotent by (plan_id, interval) lookup) --------------------
    await q.query(`INSERT IGNORE INTO plan_prices (id, plan_id, amount, currency, \`interval\`, is_active, created_at, updated_at)
      SELECT ?, plans.id, 299.00, 'EGP', 'month', 1, ?, ?
        FROM plans WHERE plans.slug = 'pro-business'
        AND NOT EXISTS (SELECT 1 FROM plan_prices pp WHERE pp.plan_id = plans.id AND pp.\`interval\` = 'month')`,
      [randomUUID(), now, now],
    );

    await q.query(`INSERT IGNORE INTO plan_prices (id, plan_id, amount, currency, \`interval\`, is_active, created_at, updated_at)
      SELECT ?, plans.id, 2499.00, 'EGP', 'year', 1, ?, ?
        FROM plans WHERE plans.slug = 'pro-business-annual'
        AND NOT EXISTS (SELECT 1 FROM plan_prices pp WHERE pp.plan_id = plans.id AND pp.\`interval\` = 'year')`,
      [randomUUID(), now, now],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // No destructive down: removing live plan rows would cascade into subscriptions.
    // Plans created by this migration are harmless if left behind.
  }
}
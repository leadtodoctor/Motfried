import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «الباقة التجريبية»: the one plan every self-signed-up company starts on (TRIAL_DAYS, 7 by default). It is marked
 * plans.is_trial, has one free monthly price, is never offered on the billing page and can never be bought or renewed.
 * Trial subscriptions made before it existed (they were put on the cheapest paid plan) are moved onto it, so the paid
 * plans they borrowed hold no trial subscriptions and can be deleted.
 */
export class TrialPlan1797000000000 implements MigrationInterface {
  name = 'TrialPlan1797000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `plans` ADD `is_trial` tinyint NOT NULL DEFAULT 0');
    const [have] = await q.query("SELECT id FROM `plans` WHERE `slug` = 'trial' LIMIT 1");
    let planId: string = have?.id;
    if (planId) {
      await q.query('UPDATE `plans` SET `is_trial` = 1, `is_active` = 1 WHERE `id` = ?', [planId]);
    } else {
      [{ id: planId }] = await q.query('SELECT UUID() AS id');
      const features = {
        tagline: 'تجربة مجانية لمدة 7 أيام',
        bullets: ['حتى 2 Setter وحساب CRM Admin', 'تطبيق Setter مع تسجيل المكالمات', 'طبيبان و3 حملات', 'ربط ملفَي Google Sheet'],
        max_users: 3,
        max_doctors: 2,
        max_campaigns: 3,
        max_sheet_links: 2,
        max_lead_sources: 2,
        max_calls_per_month: 1500,
        max_contacts_per_month: 500,
      };
      await q.query(
        "INSERT INTO `plans` (`id`, `name`, `slug`, `description`, `features`, `is_active`, `is_trial`) VALUES (?, 'الباقة التجريبية', 'trial', ?, ?, 1, 1)",
        [planId, 'تبدأ بها كل شركة جديدة تلقائيًا عند التسجيل، ولا يمكن تجديدها.', JSON.stringify(features)],
      );
    }
    const [price] = await q.query("SELECT id FROM `plan_prices` WHERE `plan_id` = ? AND `interval` = 'month' LIMIT 1", [planId]);
    let priceId: string = price?.id;
    if (!priceId) {
      [{ id: priceId }] = await q.query('SELECT UUID() AS id');
      await q.query("INSERT INTO `plan_prices` (`id`, `plan_id`, `amount`, `currency`, `interval`, `is_active`) VALUES (?, ?, 0, 'EGP', 'month', 1)", [priceId, planId]);
    }
    // a trial that was never paid for or extended past its trial end belongs to the trial plan
    await q.query(
      `UPDATE subscriptions SET plan_price_id = ?
        WHERE trial_ends_at IS NOT NULL
          AND (current_period_end IS NULL OR current_period_end <= DATE_ADD(trial_ends_at, INTERVAL 1 MINUTE))
          AND status IN ('trialing', 'expired', 'canceled')`,
      [priceId],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `plans` DROP COLUMN `is_trial`');
  }
}

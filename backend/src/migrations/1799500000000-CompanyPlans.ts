import { MigrationInterface, QueryRunner } from 'typeorm';
import { cairoDateTime, cairoParts } from '../common/clock/cairo-clock';

/** The company the unlimited plan was agreed with, matched on its name with spaces and case ignored. */
const UNLIMITED_COMPANY = 'leadtodoctor';

/**
 * Plans made for one company (plans.company_id): only that company sees one on its billing page and only it can pay
 * for it; the public catalogue, sign-up's trial and the other companies never see it.
 *
 * Adds «الباقة غير المحدودة», made for «lead todoctor»: no cap on accounts, doctors, campaigns or Google Sheet links
 * (a missing cap is no cap, see planLimitOf), billed monthly like any plan. The company's subscription is moved onto
 * it: it stays a normal monthly subscription that runs to the end of this month (Cairo) unless it was already paid
 * past that, and is renewed from the billing page like any other.
 */
export class CompanyPlans1799500000000 implements MigrationInterface {
  name = 'CompanyPlans1799500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `plans` ADD `company_id` varchar(36) NULL');
    await q.query('CREATE INDEX `IDX_plans_company_id` ON `plans` (`company_id`)');

    const companies: { id: string; name: string }[] = await q.query(
      "SELECT id, name FROM `companies` WHERE LOWER(REPLACE(`name`, ' ', '')) = ?",
      [UNLIMITED_COMPANY],
    );
    if (companies.length !== 1) {
      console.log(`CompanyPlans: ${companies.length} companies named «lead todoctor»; the unlimited plan was not added.`);
      return;
    }
    const company = companies[0];

    const [{ id: planId }] = await q.query('SELECT UUID() AS id');
    const features = {
      _display: {
        tagline: 'كل شيء دون حد',
        popular: false,
        bullets: ['حسابات دون حد', 'أطباء دون حد', 'حملات دون حد', 'ربط Google Sheet دون حد', 'ليدز ورفع ملفات دون حد'],
      },
    };
    await q.query(
      'INSERT INTO `plans` (`id`, `name`, `slug`, `description`, `features`, `is_active`, `is_trial`, `company_id`) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
      [planId, 'الباقة غير المحدودة', 'unlimited-lead-todoctor', 'باقة خاصة بالشركة: كل شيء دون حد، وتتجدد شهريًا.', JSON.stringify(features), company.id],
    );
    const [{ id: priceId }] = await q.query('SELECT UUID() AS id');
    await q.query(
      "INSERT INTO `plan_prices` (`id`, `plan_id`, `amount`, `currency`, `interval`, `is_active`) VALUES (?, ?, 999, 'EGP', 'month', 1)",
      [priceId, planId],
    );

    // the end of this month in Cairo: the first moment of next month, less a second
    const { year, month } = cairoParts(new Date());
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const monthEnd = new Date(cairoDateTime(next).getTime() - 1000);

    const [sub] = await q.query(
      'SELECT id, current_period_end FROM `subscriptions` WHERE company_id = ? ORDER BY created_at DESC LIMIT 1',
      [company.id],
    );
    if (sub) {
      const end: Date | null = sub.current_period_end ? new Date(sub.current_period_end) : null;
      const keep = end && end.getTime() > monthEnd.getTime();
      await q.query(
        `UPDATE subscriptions SET plan_price_id = ?, status = 'active', trial_ends_at = NULL, cancel_at_period_end = 0, canceled_at = NULL,
            current_period_start = COALESCE(current_period_start, NOW()), current_period_end = ?
          WHERE id = ?`,
        [priceId, keep ? end : monthEnd, sub.id],
      );
    } else {
      await q.query(
        `INSERT INTO subscriptions (id, company_id, plan_price_id, status, starts_at, current_period_start, current_period_end, cancel_at_period_end, created_at, updated_at)
          VALUES (UUID(), ?, ?, 'active', NOW(), NOW(), ?, 0, NOW(), NOW())`,
        [company.id, priceId, monthEnd],
      );
    }
    console.log(`CompanyPlans: «${company.name}» moved to «الباقة غير المحدودة».`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // the unlimited plan stays (subscriptions point at it); only the column goes, which makes it public: switch it off first
    await q.query('DROP INDEX `IDX_plans_company_id` ON `plans`');
    await q.query('ALTER TABLE `plans` DROP COLUMN `company_id`');
  }
}

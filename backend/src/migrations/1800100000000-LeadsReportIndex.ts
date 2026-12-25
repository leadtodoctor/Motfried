import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The leads of a period, with everything the reports count them by (campaign, doctor, status, source, service) in the index
 * itself. The one of `created_at` alone was left unused by the doctor's report: MySQL preferred reading every lead of the
 * company to opening the period's rows one by one. With nothing to open, it reads the period only.
 */
export class LeadsReportIndex1800100000000 implements MigrationInterface {
  name = 'LeadsReportIndex1800100000000';

  private async has(q: QueryRunner, index: string) {
    const rows: unknown[] = await q.query("SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND INDEX_NAME = ? LIMIT 1", [index]);
    return rows.length > 0;
  }

  public async up(q: QueryRunner): Promise<void> {
    if (!(await this.has(q, 'IDX_leads_period'))) {
      await q.query('ALTER TABLE `leads` ADD INDEX `IDX_leads_period` (`company_id`, `created_at`, `campaign_id`, `doctor_id`, `status`, `source`, `service_id`)');
    }
    if (await this.has(q, 'IDX_leads_created')) await q.query('ALTER TABLE `leads` DROP INDEX `IDX_leads_created`');
  }

  public async down(q: QueryRunner): Promise<void> {
    if (!(await this.has(q, 'IDX_leads_created'))) await q.query('ALTER TABLE `leads` ADD INDEX `IDX_leads_created` (`company_id`, `created_at`)');
    if (await this.has(q, 'IDX_leads_period')) await q.query('ALTER TABLE `leads` DROP INDEX `IDX_leads_period`');
  }
}

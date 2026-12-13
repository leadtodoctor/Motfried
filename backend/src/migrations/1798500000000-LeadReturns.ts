import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A person registers again (a sheet row or a doctor's form) with a number the company already has. A number stays one
 * lead, so no lead is made; each such registration is kept here instead: when it was made, for which campaign and
 * doctor, and what it did to the lead (moved to the new doctor, reopened as new, held because of a booking, or nothing
 * for a repeat). The dashboard and the doctor's report count these as «رجعوا يسجّلوا» next to the new leads.
 *
 * `source_key` identifies a sheet row across reads (the sheet is read whole every time), so a row counts once.
 * `doctor_sheets.returns_since` marks the first read after this change: rows older than a few days found on that read
 * are recorded without touching their leads, so history counts without reopening months of old leads at once.
 */
export class LeadReturns1798500000000 implements MigrationInterface {
  name = 'LeadReturns1798500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE IF NOT EXISTS `lead_returns` (' +
        '`id` bigint unsigned NOT NULL AUTO_INCREMENT, ' +
        '`company_id` varchar(36) NOT NULL, ' +
        '`lead_id` bigint unsigned NOT NULL, ' +
        '`campaign_id` bigint unsigned NOT NULL, ' +
        '`doctor_id` bigint unsigned NULL, ' +
        '`source` varchar(20) NOT NULL, ' +
        '`sheet_id` bigint unsigned NULL, ' +
        '`source_key` varchar(191) NULL, ' +
        "`action` varchar(20) NOT NULL, " +
        '`prev_campaign_id` bigint unsigned NULL, ' +
        '`prev_doctor_id` bigint unsigned NULL, ' +
        '`prev_status` varchar(30) NULL, ' +
        '`registered_at` datetime(3) NOT NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`id`), ' +
        'UNIQUE INDEX `UQ_lead_returns_key` (`company_id`, `source_key`), ' +
        'INDEX `IDX_lead_returns_day` (`company_id`, `registered_at`), ' +
        'INDEX `IDX_lead_returns_lead` (`company_id`, `lead_id`, `registered_at`)' +
        ') ENGINE=InnoDB',
    );
    const col: any[] = await q.query(
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'doctor_sheets' AND COLUMN_NAME = 'returns_since'",
    );
    if (!col.length) await q.query('ALTER TABLE `doctor_sheets` ADD `returns_since` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctor_sheets` DROP COLUMN `returns_since`');
    await q.query('DROP TABLE IF EXISTS `lead_returns`');
  }
}

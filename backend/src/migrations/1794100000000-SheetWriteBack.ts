import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sheets that are written back to: every lead pulled from a sheet remembers which sheet and which row it came from, and a
 * sheet can have the system write the lead's state into a status column of its own (and never pull a marked row again).
 * Additive: nothing is removed; `down` drops only what `up` added.
 */
export class SheetWriteBack1794100000000 implements MigrationInterface {
  name = 'SheetWriteBack1794100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `leads` ADD `source_sheet_id` bigint UNSIGNED NULL, ADD `source_sheet_row` int UNSIGNED NULL, ADD `sheet_synced_status` varchar(30) NULL');
    await q.query('CREATE INDEX `IDX_leads_sheet_sync` ON `leads` (`company_id`, `source_sheet_id`, `sheet_synced_status`)');
    await q.query(
      "ALTER TABLE `doctor_sheets` ADD `status_column` varchar(100) NOT NULL DEFAULT 'حالة النظام', ADD `write_back` tinyint NOT NULL DEFAULT 0, ADD `write_error` varchar(500) NULL, ADD `last_written_at` datetime(3) NULL",
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctor_sheets` DROP COLUMN `last_written_at`, DROP COLUMN `write_error`, DROP COLUMN `write_back`, DROP COLUMN `status_column`');
    await q.query('DROP INDEX `IDX_leads_sheet_sync` ON `leads`');
    await q.query('ALTER TABLE `leads` DROP COLUMN `sheet_synced_status`, DROP COLUMN `source_sheet_row`, DROP COLUMN `source_sheet_id`');
  }
}

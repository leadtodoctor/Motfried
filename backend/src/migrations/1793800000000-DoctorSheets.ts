import { MigrationInterface, QueryRunner } from 'typeorm';

/** Google Sheets that feed a doctor's pool automatically (Phase 2). */
export class DoctorSheets1793800000000 implements MigrationInterface {
  name = 'DoctorSheets1793800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      "CREATE TABLE `doctor_sheets` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `doctor_id` bigint UNSIGNED NOT NULL, `campaign_id` bigint UNSIGNED NOT NULL, `label` varchar(255) NOT NULL, `sheet_url` varchar(1000) NOT NULL, `columns_json` text NOT NULL, `service_id` bigint UNSIGNED NULL, `interval_minutes` int UNSIGNED NOT NULL DEFAULT '30', `enabled` tinyint NOT NULL DEFAULT 1, `next_poll_at` datetime(3) NULL, `last_polled_at` datetime(3) NULL, `last_status` varchar(20) NULL, `last_message` varchar(500) NULL, `last_added` int UNSIGNED NOT NULL DEFAULT '0', `total_added` int UNSIGNED NOT NULL DEFAULT '0', `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_doctor_sheets_due` (`enabled`, `next_poll_at`), INDEX `IDX_doctor_sheets_doctor` (`company_id`, `doctor_id`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await q.query('ALTER TABLE `doctor_sheets` ADD CONSTRAINT `FK_doctor_sheets_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `doctor_sheets` ADD CONSTRAINT `FK_doctor_sheets_doctor` FOREIGN KEY (`company_id`, `doctor_id`) REFERENCES `doctors`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `doctor_sheets` ADD CONSTRAINT `FK_doctor_sheets_campaign` FOREIGN KEY (`company_id`, `campaign_id`) REFERENCES `campaigns`(`company_id`,`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctor_sheets` DROP FOREIGN KEY `FK_doctor_sheets_campaign`');
    await q.query('ALTER TABLE `doctor_sheets` DROP FOREIGN KEY `FK_doctor_sheets_doctor`');
    await q.query('ALTER TABLE `doctor_sheets` DROP FOREIGN KEY `FK_doctor_sheets_company`');
    await q.query('DROP INDEX `IDX_doctor_sheets_doctor` ON `doctor_sheets`');
    await q.query('DROP INDEX `IDX_doctor_sheets_due` ON `doctor_sheets`');
    await q.query('DROP TABLE `doctor_sheets`');
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Campaigns made by the campaign wizard. A campaign may now cover several doctors (or every doctor): it then has no doctor
 * of its own (campaigns.doctor_id NULL), its doctors are listed in campaign_doctors (or all_doctors = 1), and each lead's
 * doctor is chosen when the lead is booked (leads.doctor_id). A lead of a one-doctor campaign keeps leads.doctor_id NULL
 * and takes the campaign's doctor, as before. The campaign also gets its service, its own ready-made messages and a
 * password-protected results page; a Setter can be linked to a campaign without a doctor (user_doctors.doctor_id NULL).
 */
export class CampaignWizard1795500000000 implements MigrationInterface {
  name = 'CampaignWizard1795500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` MODIFY `doctor_id` bigint UNSIGNED NULL');
    await q.query('ALTER TABLE `campaigns` ADD `service_id` bigint UNSIGNED NULL, ADD `all_doctors` tinyint NOT NULL DEFAULT 0');
    await q.query('ALTER TABLE `campaigns` ADD CONSTRAINT `FK_campaigns_service` FOREIGN KEY (`company_id`, `service_id`) REFERENCES `services`(`company_id`,`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');

    await q.query(
      'CREATE TABLE `campaign_doctors` (`company_id` varchar(36) NOT NULL, `campaign_id` bigint UNSIGNED NOT NULL, `doctor_id` bigint UNSIGNED NOT NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`company_id`, `campaign_id`, `doctor_id`), ' +
        'INDEX `IDX_campaign_doctors_doctor` (`company_id`, `doctor_id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `campaign_doctors` ADD CONSTRAINT `FK_campaign_doctors_campaign` FOREIGN KEY (`company_id`, `campaign_id`) REFERENCES `campaigns`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `campaign_doctors` ADD CONSTRAINT `FK_campaign_doctors_doctor` FOREIGN KEY (`company_id`, `doctor_id`) REFERENCES `doctors`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');

    await q.query('ALTER TABLE `leads` ADD `doctor_id` bigint UNSIGNED NULL');
    await q.query('CREATE INDEX `IDX_leads_doctor` ON `leads` (`company_id`, `doctor_id`)');
    await q.query('ALTER TABLE `leads` ADD CONSTRAINT `FK_leads_doctor` FOREIGN KEY (`company_id`, `doctor_id`) REFERENCES `doctors`(`company_id`,`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');

    await q.query(
      'CREATE TABLE `campaign_messages` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `campaign_id` bigint UNSIGNED NOT NULL, ' +
        '`title` varchar(255) NOT NULL, `body` text NOT NULL, `sort_order` int NOT NULL DEFAULT 0, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`id`), INDEX `IDX_campaign_messages_campaign` (`company_id`, `campaign_id`, `sort_order`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `campaign_messages` ADD CONSTRAINT `FK_campaign_messages_campaign` FOREIGN KEY (`company_id`, `campaign_id`) REFERENCES `campaigns`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');

    await q.query(
      'CREATE TABLE `campaign_portals` (`company_id` varchar(36) NOT NULL, `campaign_id` bigint UNSIGNED NOT NULL, `slug` varchar(64) NOT NULL, ' +
        '`password_hash` varchar(255) NOT NULL, `enabled` tinyint NOT NULL DEFAULT 1, `token_version` int NOT NULL DEFAULT 0, `last_seen_at` datetime(3) NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), ' +
        '`updated_by` varchar(36) NULL, PRIMARY KEY (`company_id`, `campaign_id`), UNIQUE INDEX `UQ_campaign_portals_slug` (`slug`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `campaign_portals` ADD CONSTRAINT `FK_campaign_portals_campaign` FOREIGN KEY (`company_id`, `campaign_id`) REFERENCES `campaigns`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');

    await q.query('ALTER TABLE `user_doctors` MODIFY `doctor_id` bigint UNSIGNED NULL');
    // a sheet of a several-doctor campaign has no doctor either
    await q.query('ALTER TABLE `doctor_sheets` MODIFY `doctor_id` bigint UNSIGNED NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DELETE FROM `doctor_sheets` WHERE `doctor_id` IS NULL');
    await q.query('ALTER TABLE `doctor_sheets` MODIFY `doctor_id` bigint UNSIGNED NOT NULL');
    await q.query('DELETE FROM `user_doctors` WHERE `doctor_id` IS NULL');
    await q.query('ALTER TABLE `user_doctors` MODIFY `doctor_id` bigint UNSIGNED NOT NULL');
    await q.query('DROP TABLE `campaign_portals`');
    await q.query('DROP TABLE `campaign_messages`');
    await q.query('ALTER TABLE `leads` DROP FOREIGN KEY `FK_leads_doctor`');
    await q.query('DROP INDEX `IDX_leads_doctor` ON `leads`');
    await q.query('ALTER TABLE `leads` DROP COLUMN `doctor_id`');
    await q.query('DROP TABLE `campaign_doctors`');
    await q.query('ALTER TABLE `campaigns` DROP FOREIGN KEY `FK_campaigns_service`');
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `all_doctors`, DROP COLUMN `service_id`');
    // only possible once no campaign is left without a doctor of its own
    await q.query('ALTER TABLE `campaigns` MODIFY `doctor_id` bigint UNSIGNED NOT NULL');
  }
}

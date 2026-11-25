import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each company writes its own lead statuses (any number, its own words): the Setter picks one at the end of a call and
 * the campaign results count them. Every status has a kind, one of the system's outcomes, which decides what the system
 * does (follow up, close, no answer…); a new kind, 'won', closes a lead as a success without a booking (a deal done).
 * Each doctor of a campaign also gets a personal results link.
 */
export class LeadStatuses1795600000000 implements MigrationInterface {
  name = 'LeadStatuses1795600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `lead_statuses` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `label` varchar(60) NOT NULL, ' +
        '`kind` varchar(20) NOT NULL, `color` varchar(9) NULL, `sort_order` int NOT NULL DEFAULT 0, `active` tinyint NOT NULL DEFAULT 1, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`id`), UNIQUE INDEX `UQ_lead_statuses_company_id_id` (`company_id`, `id`), INDEX `IDX_lead_statuses_company` (`company_id`, `active`, `sort_order`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `lead_statuses` ADD CONSTRAINT `FK_lead_statuses_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');

    await q.query('ALTER TABLE `leads` ADD `status_id` bigint UNSIGNED NULL');
    await q.query('CREATE INDEX `IDX_leads_status_id` ON `leads` (`company_id`, `status_id`)');
    await q.query('ALTER TABLE `call_results` ADD `status_id` bigint UNSIGNED NULL');
    await q.query(
      "ALTER TABLE `leads` MODIFY `status` enum ('new','no_answer','interested','very_interested','follow_up','booked','examined','no_show','not_interested','unreachable','won') NOT NULL DEFAULT 'new'",
    );

    await q.query(
      'CREATE TABLE `campaign_doctor_portals` (`company_id` varchar(36) NOT NULL, `campaign_id` bigint UNSIGNED NOT NULL, `doctor_id` bigint UNSIGNED NOT NULL, ' +
        '`slug` varchar(64) NOT NULL, `password_hash` varchar(255) NOT NULL, `enabled` tinyint NOT NULL DEFAULT 1, `token_version` int NOT NULL DEFAULT 0, ' +
        '`last_seen_at` datetime(3) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        '`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), `updated_by` varchar(36) NULL, ' +
        'PRIMARY KEY (`company_id`, `campaign_id`, `doctor_id`), UNIQUE INDEX `UQ_campaign_doctor_portals_slug` (`slug`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `campaign_doctor_portals` ADD CONSTRAINT `FK_campaign_doctor_portals_campaign` FOREIGN KEY (`company_id`, `campaign_id`) REFERENCES `campaigns`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `campaign_doctor_portals` ADD CONSTRAINT `FK_campaign_doctor_portals_doctor` FOREIGN KEY (`company_id`, `doctor_id`) REFERENCES `doctors`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `campaign_doctor_portals`');
    await q.query("UPDATE `leads` SET `status` = 'not_interested' WHERE `status` = 'won'");
    await q.query(
      "ALTER TABLE `leads` MODIFY `status` enum ('new','no_answer','interested','very_interested','follow_up','booked','examined','no_show','not_interested','unreachable') NOT NULL DEFAULT 'new'",
    );
    await q.query('ALTER TABLE `call_results` DROP COLUMN `status_id`');
    await q.query('DROP INDEX `IDX_leads_status_id` ON `leads`');
    await q.query('ALTER TABLE `leads` DROP COLUMN `status_id`');
    await q.query('DROP TABLE `lead_statuses`');
  }
}

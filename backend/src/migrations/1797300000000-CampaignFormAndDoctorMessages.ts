import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A campaign's own registration link (/f/:form_slug): a lead fills name, phone and WhatsApp and lands in that campaign.
 * And a campaign's messages per doctor: campaign_messages.doctor_id set = that doctor's own wording for the campaign,
 * NULL = the campaign's general messages (every doctor without his own).
 */
export class CampaignFormAndDoctorMessages1797300000000 implements MigrationInterface {
  name = 'CampaignFormAndDoctorMessages1797300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` ADD `form_slug` varchar(24) NULL, ADD `form_enabled` tinyint NOT NULL DEFAULT 1');
    await q.query('CREATE UNIQUE INDEX `UQ_campaigns_form_slug` ON `campaigns` (`form_slug`)');
    await q.query('ALTER TABLE `campaign_messages` ADD `doctor_id` bigint UNSIGNED NULL');
    await q.query('CREATE INDEX `IDX_campaign_messages_doctor` ON `campaign_messages` (`company_id`, `campaign_id`, `doctor_id`, `sort_order`)');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `IDX_campaign_messages_doctor` ON `campaign_messages`');
    await q.query('ALTER TABLE `campaign_messages` DROP COLUMN `doctor_id`');
    await q.query('DROP INDEX `UQ_campaigns_form_slug` ON `campaigns`');
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `form_enabled`, DROP COLUMN `form_slug`');
  }
}

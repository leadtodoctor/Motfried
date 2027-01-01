import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `subscription_mails`: each email about a company's subscription (the reminders before it ends, the receipt of a
 * payment), one row per email, so none goes twice. Payments made before this exists are marked as done: their
 * companies get no late receipt.
 */
export class SubscriptionMails1800300000000 implements MigrationInterface {
  name = 'SubscriptionMails1800300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE IF NOT EXISTS `subscription_mails` (' +
        '`mail_key` varchar(120) NOT NULL, ' +
        '`company_id` varchar(36) NOT NULL, ' +
        '`email` varchar(255) NULL, ' +
        '`attempts` int NOT NULL DEFAULT 0, ' +
        '`tried_at` datetime(3) NULL, ' +
        '`sent_at` datetime(3) NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`mail_key`), ' +
        'INDEX `IDX_subscription_mails_company` (`company_id`)' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      "INSERT IGNORE INTO `subscription_mails` (`mail_key`, `company_id`, `sent_at`) SELECT CONCAT('paid:', p.`id`), s.`company_id`, CURRENT_TIMESTAMP(3) FROM `payments` p JOIN `subscriptions` s ON s.`id` = p.`subscription_id` WHERE p.`status` = 'succeeded'",
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS `subscription_mails`');
  }
}

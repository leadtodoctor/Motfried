import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «المساعد الذكي» is paid for in requests. `assistant_credits`: each company's balance (one request is one message to
 * the assistant; the first use gives 5 free ones, once). `assistant_credit_ledger`: every change to it and why.
 * `assistant_credit_packs`: what the platform admin sells (a number of requests at a price).
 * `assistant_credit_requests`: a company's claim that it paid for a pack by InstaPay; nothing is added until the
 * platform admin approves it.
 */
export class AssistantCredits1799300000002 implements MigrationInterface {
  name = 'AssistantCredits1799300000002';

  public async up(q: QueryRunner): Promise<void> {
    const has = async (t: string) => (await q.query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [t])).length > 0;
    if (!(await has('assistant_credits'))) {
      await q.query(
        'CREATE TABLE `assistant_credits` (`company_id` varchar(36) NOT NULL, `balance` int NOT NULL DEFAULT 0, `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (`company_id`)) ENGINE=InnoDB',
      );
      await q.query('ALTER TABLE `assistant_credits` ADD CONSTRAINT `FK_assistant_credits_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
    if (!(await has('assistant_credit_ledger'))) {
      await q.query(
        "CREATE TABLE `assistant_credit_ledger` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `delta` int NOT NULL, `reason` varchar(20) NOT NULL, `ref` varchar(64) NULL, `user_id` varchar(36) NULL, `note` varchar(255) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_assistant_credit_ledger_company` (`company_id`, `id`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
      await q.query('ALTER TABLE `assistant_credit_ledger` ADD CONSTRAINT `FK_assistant_credit_ledger_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
    if (!(await has('assistant_credit_packs'))) {
      await q.query(
        "CREATE TABLE `assistant_credit_packs` (`id` int UNSIGNED NOT NULL AUTO_INCREMENT, `name` varchar(80) NOT NULL, `requests` int UNSIGNED NOT NULL, `price` decimal(12,2) NOT NULL, `currency` varchar(10) NOT NULL DEFAULT 'EGP', `active` tinyint NOT NULL DEFAULT 1, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
    }
    if (!(await has('assistant_credit_requests'))) {
      await q.query(
        "CREATE TABLE `assistant_credit_requests` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `pack_id` int UNSIGNED NOT NULL, `pack_name` varchar(80) NOT NULL, `requests` int UNSIGNED NOT NULL, `amount` decimal(12,2) NOT NULL, `currency` varchar(10) NOT NULL, `reference` varchar(100) NOT NULL, `reference_key` varchar(100) NOT NULL, `payer_phone` varchar(30) NULL, `note` varchar(500) NULL, `status` varchar(12) NOT NULL DEFAULT 'pending', `requested_by` varchar(36) NOT NULL, `reviewed_by` varchar(36) NULL, `reviewed_at` datetime(3) NULL, `review_note` varchar(500) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `UQ_assistant_credit_requests_reference` (`reference_key`), INDEX `IDX_assistant_credit_requests_company` (`company_id`, `status`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
      await q.query('ALTER TABLE `assistant_credit_requests` ADD CONSTRAINT `FK_assistant_credit_requests_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `assistant_credit_requests` DROP FOREIGN KEY `FK_assistant_credit_requests_company`');
    await q.query('DROP TABLE `assistant_credit_requests`');
    await q.query('DROP TABLE `assistant_credit_packs`');
    await q.query('ALTER TABLE `assistant_credit_ledger` DROP FOREIGN KEY `FK_assistant_credit_ledger_company`');
    await q.query('DROP TABLE `assistant_credit_ledger`');
    await q.query('ALTER TABLE `assistant_credits` DROP FOREIGN KEY `FK_assistant_credits_company`');
    await q.query('DROP TABLE `assistant_credits`');
  }
}

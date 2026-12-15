import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «المساعد الذكي» in the web chat. `assistant_messages`: each member's own conversation with it (their questions and its
 * answers, with the tokens each answer cost, for the per-company monthly cap). `assistant_actions`: what it prepared for
 * the member to approve (a new campaign, leads to add): nothing is changed until that member presses «تأكيد».
 */
export class Assistant1799300000000 implements MigrationInterface {
  name = 'Assistant1799300000000';

  public async up(q: QueryRunner): Promise<void> {
    const has = async (t: string) => (await q.query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [t])).length > 0;
    if (!(await has('assistant_messages'))) {
      await q.query(
        "CREATE TABLE `assistant_messages` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `role` varchar(12) NOT NULL, `body` text NOT NULL, `meta` text NULL, `tokens` int UNSIGNED NOT NULL DEFAULT 0, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_assistant_messages_user` (`company_id`, `user_id`, `id`), INDEX `IDX_assistant_messages_usage` (`company_id`, `created_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
      await q.query('ALTER TABLE `assistant_messages` ADD CONSTRAINT `FK_assistant_messages_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
    if (!(await has('assistant_actions'))) {
      await q.query(
        "CREATE TABLE `assistant_actions` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `kind` varchar(40) NOT NULL, `payload` text NOT NULL, `summary` text NOT NULL, `status` varchar(12) NOT NULL DEFAULT 'pending', `result` text NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `expires_at` datetime(3) NOT NULL, `done_at` datetime(3) NULL, INDEX `IDX_assistant_actions_user` (`company_id`, `user_id`, `status`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
      await q.query('ALTER TABLE `assistant_actions` ADD CONSTRAINT `FK_assistant_actions_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `assistant_actions` DROP FOREIGN KEY `FK_assistant_actions_company`');
    await q.query('DROP TABLE `assistant_actions`');
    await q.query('ALTER TABLE `assistant_messages` DROP FOREIGN KEY `FK_assistant_messages_company`');
    await q.query('DROP TABLE `assistant_messages`');
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «المساعد الذكي» in separate conversations: each request can live in its own thread, with its own history, so one
 * long task does not weigh on (or wait for) another. `assistant_threads` holds a member's conversations; each message
 * and each prepared action names its thread. Earlier messages go into one «محادثة سابقة» per member.
 */
export class AssistantThreads1799300000001 implements MigrationInterface {
  name = 'AssistantThreads1799300000001';

  public async up(q: QueryRunner): Promise<void> {
    const has = async (t: string) => (await q.query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [t])).length > 0;
    const hasCol = async (t: string, c: string) =>
      (await q.query('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [t, c])).length > 0;
    if (!(await has('assistant_threads'))) {
      await q.query(
        "CREATE TABLE `assistant_threads` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `title` varchar(120) NOT NULL DEFAULT '', `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_assistant_threads_user` (`company_id`, `user_id`, `updated_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
      );
      await q.query('ALTER TABLE `assistant_threads` ADD CONSTRAINT `FK_assistant_threads_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    }
    if (!(await hasCol('assistant_messages', 'thread_id'))) {
      await q.query('ALTER TABLE `assistant_messages` ADD `thread_id` bigint UNSIGNED NULL, ADD INDEX `IDX_assistant_messages_thread` (`company_id`, `user_id`, `thread_id`, `id`)');
    }
    if (!(await hasCol('assistant_actions', 'thread_id'))) {
      await q.query('ALTER TABLE `assistant_actions` ADD `thread_id` bigint UNSIGNED NULL');
    }
    // what was said before threads: one earlier conversation per member
    await q.query(
      "INSERT INTO assistant_threads (company_id, user_id, title, created_at, updated_at) SELECT company_id, user_id, 'محادثة سابقة', MIN(created_at), MAX(created_at) FROM assistant_messages WHERE thread_id IS NULL AND role IN ('user', 'assistant') GROUP BY company_id, user_id",
    );
    await q.query(
      "UPDATE assistant_messages m JOIN assistant_threads t ON t.company_id = m.company_id AND t.user_id = m.user_id AND t.title = 'محادثة سابقة' SET m.thread_id = t.id WHERE m.thread_id IS NULL AND m.role IN ('user', 'assistant')",
    );
    await q.query(
      "UPDATE assistant_actions a JOIN assistant_threads t ON t.company_id = a.company_id AND t.user_id = a.user_id AND t.title = 'محادثة سابقة' SET a.thread_id = t.id WHERE a.thread_id IS NULL",
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `assistant_actions` DROP COLUMN `thread_id`');
    await q.query('ALTER TABLE `assistant_messages` DROP INDEX `IDX_assistant_messages_thread`, DROP COLUMN `thread_id`');
    await q.query('ALTER TABLE `assistant_threads` DROP FOREIGN KEY `FK_assistant_threads_company`');
    await q.query('DROP TABLE `assistant_threads`');
  }
}

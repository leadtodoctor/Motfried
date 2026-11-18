import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chat: one support thread per company (its CRM Admins with the platform administrator) and one internal thread per
 * company member (that member with the company's CRM Admins). `member_key` is the member's id for an internal thread and
 * '' for the support one, so each pair exists once.
 */
export class Chat1795200000000 implements MigrationInterface {
  name = 'Chat1795200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `chat_threads` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `kind` varchar(10) NOT NULL, ' +
        "`member_key` varchar(36) NOT NULL DEFAULT '', `last_message_at` datetime(3) NULL, `last_preview` varchar(200) NULL, " +
        '`asker_read_at` datetime(3) NULL, `answerer_read_at` datetime(3) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'UNIQUE INDEX `UQ_chat_threads_pair` (`company_id`, `kind`, `member_key`), INDEX `IDX_chat_threads_recent` (`kind`, `last_message_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `chat_threads` ADD CONSTRAINT `FK_chat_threads_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query(
      'CREATE TABLE `chat_messages` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `thread_id` bigint UNSIGNED NOT NULL, `company_id` varchar(36) NOT NULL, ' +
        '`sender_user_id` varchar(36) NOT NULL, `side` varchar(10) NOT NULL, `body` text NOT NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'INDEX `IDX_chat_messages_thread` (`thread_id`, `id`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `chat_messages` ADD CONSTRAINT `FK_chat_messages_thread` FOREIGN KEY (`thread_id`) REFERENCES `chat_threads`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `chat_messages`');
    await q.query('DROP TABLE `chat_threads`');
  }
}

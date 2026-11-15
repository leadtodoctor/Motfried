import { MigrationInterface, QueryRunner } from 'typeorm';

/** Call recordings: one row per recorded call (the audio itself is a file on disk), and the permission that guards them. */
export class CallRecordings1794600000000 implements MigrationInterface {
  name = 'CallRecordings1794600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `call_recordings` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `device_call_id` bigint NOT NULL, `phone_number` varchar(30) NOT NULL, `direction` varchar(10) NOT NULL, `duration_seconds` int UNSIGNED NOT NULL DEFAULT 0, `occurred_at` bigint NOT NULL, `file_key` varchar(64) NOT NULL, `mime` varchar(40) NOT NULL, `size_bytes` bigint UNSIGNED NOT NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `UQ_call_recordings_device` (`company_id`, `user_id`, `device_call_id`), INDEX `IDX_call_recordings_company_time` (`company_id`, `occurred_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `call_recordings` ADD CONSTRAINT `FK_call_recordings_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
    await q.query('INSERT INTO `permissions` (`key`, `group_name`, `description`) VALUES (?, ?, ?)', [
      'recordings.manage',
      'reports',
      "Listen to and delete the recorded calls of the company's reps",
    ]);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DELETE FROM `role_permissions` WHERE `permission_key` = ?', ['recordings.manage']);
    await q.query('DELETE FROM `permissions` WHERE `key` = ?', ['recordings.manage']);
    await q.query('ALTER TABLE `call_recordings` DROP FOREIGN KEY `FK_call_recordings_company`');
    await q.query('DROP TABLE `call_recordings`');
  }
}

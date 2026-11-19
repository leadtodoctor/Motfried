import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Email codes: when an account's email was confirmed (accounts that exist already count as confirmed), and the one-time
 * codes that finish a dashboard sign-in (stored hashed).
 */
export class EmailCodes1795300000000 implements MigrationInterface {
  name = 'EmailCodes1795300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `email_verified_at` datetime(3) NULL');
    await q.query('UPDATE `users` SET `email_verified_at` = CURRENT_TIMESTAMP(3)');
    await q.query(
      'CREATE TABLE `login_otps` (`id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `code_hash` varchar(100) NOT NULL, ' +
        '`attempts` int UNSIGNED NOT NULL DEFAULT 0, `expires_at` datetime(3) NOT NULL, `used_at` datetime(3) NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_login_otps_user` (`user_id`, `created_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `login_otps`');
    await q.query('ALTER TABLE `users` DROP COLUMN `email_verified_at`');
  }
}

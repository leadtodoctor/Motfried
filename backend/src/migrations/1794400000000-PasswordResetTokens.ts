import { MigrationInterface, QueryRunner } from 'typeorm';

/** Forgot password: one row per reset link that was issued, so a link works once and can be told apart from a forged one. */
export class PasswordResetTokens1794400000000 implements MigrationInterface {
  name = 'PasswordResetTokens1794400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `password_reset_tokens` (`id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `expires_at` datetime(3) NOT NULL, `used_at` datetime(3) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_password_reset_tokens_user` (`user_id`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `password_reset_tokens` ADD CONSTRAINT `FK_password_reset_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `password_reset_tokens` DROP FOREIGN KEY `FK_password_reset_tokens_user`');
    await q.query('DROP TABLE `password_reset_tokens`');
  }
}

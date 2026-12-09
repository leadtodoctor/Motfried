import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A call started from the app: one row the moment the rep taps «اتصل», before the phone rings. It is what moves a lead's
 * «محاولة n من m» at once for everybody (the phone's own log reaches the server only later, and a result only when the
 * rep records one), and what lets the server refuse a call past the day's allowance.
 */
export class CallAttempts1798100000000 implements MigrationInterface {
  name = 'CallAttempts1798100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE IF NOT EXISTS `call_attempts` (' +
        '`id` bigint unsigned NOT NULL AUTO_INCREMENT, ' +
        '`company_id` varchar(36) NOT NULL, ' +
        '`lead_id` bigint unsigned NOT NULL, ' +
        '`user_id` varchar(255) NOT NULL, ' +
        '`phone_number` varchar(30) NULL, ' +
        '`started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`id`), ' +
        'INDEX `IDX_call_attempts_lead` (`company_id`, `lead_id`, `started_at`), ' +
        'INDEX `IDX_call_attempts_user` (`company_id`, `user_id`, `started_at`)' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS `call_attempts`');
  }
}

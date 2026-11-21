import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Only an account that signed itself up has to confirm its email before using the dashboard. Accounts an admin created
 * (setters, media buyers, the platform admin) are vouched for: mark the ones made before that rule as confirmed.
 */
export class VerifyInvitedUsers1795400000000 implements MigrationInterface {
  name = 'VerifyInvitedUsers1795400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'UPDATE `users` u SET u.`email_verified_at` = CURRENT_TIMESTAMP(3) WHERE u.`email_verified_at` IS NULL AND NOT EXISTS (SELECT 1 FROM `companies` c WHERE c.`owner_user_id` = u.`id`)',
    );
  }

  public async down(): Promise<void> {
    // nothing to undo: a confirmed address stays confirmed
  }
}

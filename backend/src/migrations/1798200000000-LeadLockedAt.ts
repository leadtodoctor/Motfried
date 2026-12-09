import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When a lead was locked by its last «لم يرد»: closed as unreachable (no more calls) but kept in the rep's list for the
 * WhatsApp message until the rep closes it (see modules/mobile/lifecycle/lead-lock.ts).
 */
export class LeadLockedAt1798200000000 implements MigrationInterface {
  name = 'LeadLockedAt1798200000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'locked_at'");
    if (!has.length) await q.query('ALTER TABLE `leads` ADD COLUMN `locked_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `leads` DROP COLUMN `locked_at`');
  }
}

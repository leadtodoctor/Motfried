import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When the lead's note was last written (`leads.notes_at`): a note is a follow-up, and the app shows the lead's last
 * follow-up (call, note, result, anything). One nullable column; no existing row changes.
 */
export class LeadNotesAt1798900000000 implements MigrationInterface {
  name = 'LeadNotesAt1798900000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query(
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'notes_at'",
    );
    if (!has.length) await q.query('ALTER TABLE `leads` ADD COLUMN `notes_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `leads` DROP COLUMN `notes_at`');
  }
}

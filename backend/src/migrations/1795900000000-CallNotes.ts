import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A note the rep writes on one call from the phone's call history (who wrote it is the call's rep, when is
 * `note_at`). Two nullable columns; no existing row changes.
 */
export class CallNotes1795900000000 implements MigrationInterface {
  name = 'CallNotes1795900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_log_entries` ADD `note` varchar(1000) NULL, ADD `note_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_log_entries` DROP COLUMN `note_at`, DROP COLUMN `note`');
  }
}

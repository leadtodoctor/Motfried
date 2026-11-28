import { MigrationInterface, QueryRunner } from 'typeorm';

/** When each rep accepted the call-recording notice in the app. One nullable column; no existing row changes. */
export class RecordingConsent1796100000000 implements MigrationInterface {
  name = 'RecordingConsent1796100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `recording_consent_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` DROP COLUMN `recording_consent_at`');
  }
}

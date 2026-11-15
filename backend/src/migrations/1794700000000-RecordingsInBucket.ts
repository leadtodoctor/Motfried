import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recordings now live in a Railway Bucket: `file_key` holds the whole object key (recordings/<company>/<rep>/<file>), which is longer than the old bare file name. */
export class RecordingsInBucket1794700000000 implements MigrationInterface {
  name = 'RecordingsInBucket1794700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_recordings` MODIFY `file_key` varchar(160) NOT NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_recordings` MODIFY `file_key` varchar(64) NOT NULL');
  }
}

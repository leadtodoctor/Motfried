import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Privacy clean-up of the synced call log. Older app builds uploaded every SIM's calls together with the name the
 * rep's own phonebook gave each number. From now on a phonebook name is kept only for a call that matched a lead;
 * this clears the names already stored on calls that matched none. Numbers, times and durations are untouched
 * (other-line calls are removed by the server on the rep's next sync, once the app reports its work line).
 * Not reversible: the cleared names are gone on purpose.
 */
export class CallLogPrivacy1796000000000 implements MigrationInterface {
  name = 'CallLogPrivacy1796000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('UPDATE `call_log_entries` SET `cached_name` = NULL WHERE `lead_id` IS NULL AND `cached_name` IS NOT NULL');
  }

  public async down(): Promise<void> {
    // nothing to restore
  }
}

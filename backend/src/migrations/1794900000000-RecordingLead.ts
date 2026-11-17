import { MigrationInterface, QueryRunner } from 'typeorm';

/** Each call recording names the lead it belongs to (matched by the number at upload), so a lead's page can play its calls. */
export class RecordingLead1794900000000 implements MigrationInterface {
  name = 'RecordingLead1794900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_recordings` ADD `lead_id` bigint NULL');
    await q.query('CREATE INDEX `IDX_call_recordings_lead` ON `call_recordings` (`company_id`, `lead_id`)');
    // recordings already uploaded: match the stored number to the lead that carries it
    await q.query(
      'UPDATE call_recordings r JOIN lead_phones p ON p.company_id = r.company_id AND p.phone_key = r.phone_number SET r.lead_id = p.lead_id WHERE r.lead_id IS NULL',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `IDX_call_recordings_lead` ON `call_recordings`');
    await q.query('ALTER TABLE `call_recordings` DROP COLUMN `lead_id`');
  }
}

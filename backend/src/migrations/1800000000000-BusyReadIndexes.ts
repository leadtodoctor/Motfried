import { MigrationInterface, QueryRunner } from 'typeorm';

type Change = { table: string; add?: [name: string, columns: string]; drop?: string };

/**
 * Indexes for the reads the call center repeats all day, each in the order its query asks (measured on the live tables,
 * 2026-12-25). Nearly all rows are one company's, so an index is only as good as what follows `company_id` in it.
 * Columns compared with `=` come first, then the one compared with a range or sorted; one that ends with what the query
 * counts answers it without opening the rows.
 */
const CHANGES: Change[] = [
  // «every version of this person»: `id = ? OR root_lead_id = ?` reads two indexes only when each starts with its own column
  { table: 'leads', add: ['IDX_leads_root_lead', '`root_lead_id`, `company_id`'], drop: 'IDX_leads_root' },
  // a rep's open leads, and among them the ones pulled before a moment
  { table: 'leads', add: ['IDX_leads_owner_status_claimed', '`company_id`, `owner_user_id`, `status`, `claimed_at`'], drop: 'IDX_leads_owner_status' },
  // what arrived in a period (overview, doctor's report, clinic page, media)
  { table: 'leads', add: ['IDX_leads_created', '`company_id`, `created_at`'] },
  // whose number is this: the last ten digits, for every call the phones upload and every call that rings
  { table: 'lead_phones', add: ['IDX_lead_phones_tail', '`company_id`, (RIGHT(`phone_key`, 10))'] },
  { table: 'call_log_entries', add: ['IDX_call_log_tail', '`company_id`, (RIGHT(`phone_number`, 10))'] },
  // the results of a day, whoever recorded them
  { table: 'call_results', add: ['IDX_call_results_created', '`company_id`, `created_at`'] },
  // a rep's standing bookings by the visit's time; and the visits, and the bookings made, in a period
  { table: 'bookings', add: ['IDX_bookings_owner_status_visit', '`company_id`, `reminder_owner_user_id`, `status`, `scheduled_for`'], drop: 'IDX_bookings_reminder_owner' },
  { table: 'bookings', add: ['IDX_bookings_visit', '`company_id`, `scheduled_for`'] },
  { table: 'bookings', add: ['IDX_bookings_created', '`company_id`, `created_at`'] },
  // a rep's last pull
  { table: 'lead_handovers', add: ['IDX_lead_handovers_to_reason', '`company_id`, `to_user_id`, `reason`, `created_at`'], drop: 'FK_lead_handovers_to' },
];

/** What a dropped index was, to put it back. */
const DROPPED: Record<string, string> = {
  IDX_leads_root: '`company_id`, `root_lead_id`',
  IDX_leads_owner_status: '`company_id`, `owner_user_id`, `status`',
  IDX_bookings_reminder_owner: '`company_id`, `reminder_owner_user_id`, `scheduled_for`',
  FK_lead_handovers_to: '`company_id`, `to_user_id`',
};

/** Every new index is built before the one it replaces goes, so no query and no foreign key is without one in between. */
export class BusyReadIndexes1800000000000 implements MigrationInterface {
  name = 'BusyReadIndexes1800000000000';

  private async has(q: QueryRunner, table: string, index: string) {
    const rows: unknown[] = await q.query('SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1', [table, index]);
    return rows.length > 0;
  }

  public async up(q: QueryRunner): Promise<void> {
    for (const { table, add, drop } of CHANGES) {
      if (add && !(await this.has(q, table, add[0]))) await q.query(`ALTER TABLE \`${table}\` ADD INDEX \`${add[0]}\` (${add[1]})`);
      // MySQL itself drops an index it made for a foreign key once another serves it
      if (drop && (await this.has(q, table, drop))) await q.query(`ALTER TABLE \`${table}\` DROP INDEX \`${drop}\``);
    }
    for (const table of new Set(CHANGES.map((c) => c.table))) await q.query(`ANALYZE TABLE \`${table}\``);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const { table, add, drop } of [...CHANGES].reverse()) {
      if (drop && !(await this.has(q, table, drop))) await q.query(`ALTER TABLE \`${table}\` ADD INDEX \`${drop}\` (${DROPPED[drop]})`);
      if (add && (await this.has(q, table, add[0]))) await q.query(`ALTER TABLE \`${table}\` DROP INDEX \`${add[0]}\``);
    }
  }
}

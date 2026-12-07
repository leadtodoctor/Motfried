import { MigrationInterface, QueryRunner } from 'typeorm';
import { cairoDateTime } from '../common/clock/cairo-clock';

/**
 * Visit times brought over from the original app. It kept scheduled_for as the Cairo wall time the rep typed, and the
 * importer stored that text as if it were UTC, so every imported visit read two hours late (three in summer time).
 * The imported bookings are the ones created before their company was (the importer makes the company first, from data
 * exported before that), and a visit moved in this system since then already holds the right time, so it is left alone.
 * Each one is re-read as the Cairo wall time it is, which also gets the summer offset right.
 */
export class LegacyVisitTimes1797600000000 implements MigrationInterface {
  name = 'LegacyVisitTimes1797600000000';

  public async up(q: QueryRunner): Promise<void> {
    const rows: { id: number; companyId: string; at: Date | string }[] = await q.query(
      `SELECT b.id, b.company_id AS companyId, b.scheduled_for AS at
         FROM bookings b JOIN companies c ON c.id = b.company_id
        WHERE b.created_at < c.created_at
          AND NOT EXISTS (SELECT 1 FROM booking_events e WHERE e.company_id = b.company_id AND e.booking_id = b.id
                          AND e.kind IN ('rescheduled', 'reminder_rescheduled') AND e.at > c.created_at)`,
    );
    for (const r of rows) {
      const wall = r.at instanceof Date ? r.at.toISOString() : String(r.at).replace(' ', 'T');
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(wall);
      if (!m) continue;
      const fixed = cairoDateTime(m[1], m[2]);
      if (Number.isNaN(fixed.getTime())) continue;
      await q.query('UPDATE bookings SET scheduled_for = ? WHERE company_id = ? AND id = ?', [fixed, r.companyId, r.id]);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    // Not reversible from the data alone (which rows were moved is not recorded); the original export holds the old values.
    void q;
  }
}

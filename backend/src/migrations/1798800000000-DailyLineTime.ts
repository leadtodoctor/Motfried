import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A rep's day in seconds on the phone, as the app works it out from the call log and the moments the line went idle:
 * time on the line (ring + talk, overlapping calls once), the ring over every call (missed and unanswered ones too), and
 * ring + talk split into calls placed and calls received.
 */
const COLUMNS = ['line_seconds', 'ring_all_seconds', 'outgoing_line_seconds', 'incoming_line_seconds'];

export class DailyLineTime1798800000000 implements MigrationInterface {
  name = 'DailyLineTime1798800000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const col of COLUMNS) {
      const has: any[] = await q.query(
        "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_stats' AND COLUMN_NAME = ?",
        [col],
      );
      if (!has.length) await q.query(`ALTER TABLE \`daily_stats\` ADD COLUMN \`${col}\` int unsigned NOT NULL DEFAULT 0`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE \`daily_stats\` ${COLUMNS.map((c) => `DROP COLUMN \`${c}\``).join(', ')}`);
  }
}

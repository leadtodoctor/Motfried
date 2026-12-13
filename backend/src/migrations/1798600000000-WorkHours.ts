import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Working hours ('HH:mm' Cairo wall time) of a doctor (or its counterpart in other industries), and an optional override
 * on a campaign. The app's booking time reel lists 10-minute slots inside them; empty means 09:00–23:00.
 */
export class WorkHours1798600000000 implements MigrationInterface {
  name = 'WorkHours1798600000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['doctors', 'campaigns']) {
      for (const col of ['work_start', 'work_end']) {
        const has: any[] = await q.query(
          'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
          [table, col],
        );
        if (!has.length) await q.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` varchar(5) NULL`);
      }
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const table of ['doctors', 'campaigns']) await q.query(`ALTER TABLE \`${table}\` DROP COLUMN \`work_start\`, DROP COLUMN \`work_end\``);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `followup_reminded_at` on a treatment-plan case: when the phone of the rep who holds it last showed the «اتصل بـ…»
 * notification for a week without contact. The dashboard's «التذكير» column reads it.
 */
export class PlanReminded1799100000000 implements MigrationInterface {
  name = 'PlanReminded1799100000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query(
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fin_cases' AND COLUMN_NAME = 'followup_reminded_at'",
    );
    if (!has.length) await q.query('ALTER TABLE `fin_cases` ADD COLUMN `followup_reminded_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `fin_cases` DROP COLUMN `followup_reminded_at`');
  }
}

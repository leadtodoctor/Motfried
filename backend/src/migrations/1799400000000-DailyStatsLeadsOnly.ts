import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `daily_stats.leads_only`: the day's figures were counted over calls with the company's leads only (app 1.0.106 on).
 * A row written that way is never overwritten by an older build, whose figures still include every call on the line.
 */
export class DailyStatsLeadsOnly1799400000000 implements MigrationInterface {
  name = 'DailyStatsLeadsOnly1799400000000';

  public async up(q: QueryRunner): Promise<void> {
    const [has] = await q.query("SELECT 1 AS x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_stats' AND COLUMN_NAME = 'leads_only'");
    if (!has) await q.query('ALTER TABLE `daily_stats` ADD `leads_only` tinyint NOT NULL DEFAULT 0');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `daily_stats` DROP COLUMN `leads_only`');
  }
}

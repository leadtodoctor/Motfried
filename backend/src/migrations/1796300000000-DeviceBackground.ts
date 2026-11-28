import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two more facts each phone reports: whether Android's battery optimisation restricts the app (the background sync
 * stops), and when the background sync last ran. Nullable: older builds report neither. No existing row changes.
 */
export class DeviceBackground1796300000000 implements MigrationInterface {
  name = 'DeviceBackground1796300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `device_status` ADD `battery_restricted` tinyint NULL, ADD `background_sync_at` bigint NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `device_status` DROP COLUMN `background_sync_at`, DROP COLUMN `battery_restricted`');
  }
}

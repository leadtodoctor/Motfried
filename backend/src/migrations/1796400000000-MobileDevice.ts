import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One phone per Setter account: the id the app makes for the phone, its maker and model, and when it was tied.
 * Nullable; every existing account starts tied to no phone and is tied at its next sign-in. No existing row changes.
 */
export class MobileDevice1796400000000 implements MigrationInterface {
  name = 'MobileDevice1796400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `mobile_device_id` varchar(64) NULL, ADD `mobile_device_name` varchar(120) NULL, ADD `mobile_device_bound_at` datetime(3) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` DROP COLUMN `mobile_device_bound_at`, DROP COLUMN `mobile_device_name`, DROP COLUMN `mobile_device_id`');
  }
}

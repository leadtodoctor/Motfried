import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The last state each rep's phone reported: app version, Android version and maker, which permissions are granted,
 * whether recordings can be found, and how many uploads wait. One row per rep (replaced on every report); no IMEI,
 * serial or advertising id is collected.
 */
export class DeviceStatus1795800000000 implements MigrationInterface {
  name = 'DeviceStatus1795800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `device_status` (' +
        '`company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, ' +
        '`app_version` varchar(30) NULL, `android_sdk` int NULL, `manufacturer` varchar(60) NULL, `model` varchar(80) NULL, ' +
        '`call_log_permission` tinyint NOT NULL DEFAULT 0, `audio_permission` tinyint NOT NULL DEFAULT 0, `notification_permission` tinyint NOT NULL DEFAULT 0, ' +
        '`recording_support` varchar(30) NULL, `pending_recordings` int NOT NULL DEFAULT 0, ' +
        '`last_sync_at` bigint NULL, `last_sync_error` varchar(255) NULL, ' +
        '`reported_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`company_id`, `user_id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `device_status` ADD CONSTRAINT `FK_device_status_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `device_status` DROP FOREIGN KEY `FK_device_status_company`');
    await q.query('DROP TABLE `device_status`');
  }
}

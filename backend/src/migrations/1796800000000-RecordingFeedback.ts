import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two things around the call recordings:
 *  - recording_feedback: the CRM Admin's note on one recording, delivered to the Setter who made the call;
 *  - recording_alerts: an answered call with a lead for which no recording reached the server (made by
 *    RecordingAlertsJob), shown to the CRM Admin until a recording arrives or someone marks it seen.
 */
export class RecordingFeedback1796800000000 implements MigrationInterface {
  name = 'RecordingFeedback1796800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `recording_feedback` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `recording_id` bigint UNSIGNED NOT NULL, `author_user_id` varchar(36) NOT NULL, `setter_user_id` varchar(36) NOT NULL, `lead_id` bigint UNSIGNED NULL, `body` text NOT NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `read_at` datetime(3) NULL, INDEX `IDX_recording_feedback_setter` (`company_id`, `setter_user_id`, `read_at`), INDEX `IDX_recording_feedback_recording` (`recording_id`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `recording_feedback` ADD CONSTRAINT `FK_recording_feedback_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `recording_feedback` ADD CONSTRAINT `FK_recording_feedback_recording` FOREIGN KEY (`recording_id`) REFERENCES `call_recordings`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query(
      'CREATE TABLE `recording_alerts` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `lead_id` bigint UNSIGNED NULL, `call_log_id` bigint UNSIGNED NOT NULL, `device_call_id` bigint UNSIGNED NULL, `phone_number` varchar(30) NOT NULL, `occurred_at` bigint UNSIGNED NOT NULL, `duration_seconds` int UNSIGNED NOT NULL DEFAULT 0, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `resolved_at` datetime(3) NULL, `seen_at` datetime(3) NULL, `seen_by` varchar(36) NULL, UNIQUE INDEX `UQ_recording_alerts_call` (`call_log_id`), INDEX `IDX_recording_alerts_open` (`company_id`, `resolved_at`, `seen_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `recording_alerts` ADD CONSTRAINT `FK_recording_alerts_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `recording_alerts` DROP FOREIGN KEY `FK_recording_alerts_company`');
    await q.query('DROP TABLE `recording_alerts`');
    await q.query('ALTER TABLE `recording_feedback` DROP FOREIGN KEY `FK_recording_feedback_recording`');
    await q.query('ALTER TABLE `recording_feedback` DROP FOREIGN KEY `FK_recording_feedback_company`');
    await q.query('DROP TABLE `recording_feedback`');
  }
}

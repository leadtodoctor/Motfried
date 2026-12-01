import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A call that reached the server with no recording is followed up like a recorded one:
 *  - recording_feedback.alert_id: the CRM Admin's note on such an alert, delivered to the Setter like any other note
 *    (recording_id is then empty: there is no recording to attach it to);
 *  - recording_alerts.seen_note: what the CRM Admin wrote when closing it with «تم الاطلاع», the only way it closes.
 */
export class RecordingAlertFeedback1796900000000 implements MigrationInterface {
  name = 'RecordingAlertFeedback1796900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `recording_feedback` DROP FOREIGN KEY `FK_recording_feedback_recording`');
    await q.query('ALTER TABLE `recording_feedback` MODIFY `recording_id` bigint UNSIGNED NULL');
    await q.query('ALTER TABLE `recording_feedback` ADD CONSTRAINT `FK_recording_feedback_recording` FOREIGN KEY (`recording_id`) REFERENCES `call_recordings`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `recording_feedback` ADD `alert_id` bigint UNSIGNED NULL');
    await q.query('CREATE INDEX `IDX_recording_feedback_alert` ON `recording_feedback` (`alert_id`)');
    await q.query('ALTER TABLE `recording_feedback` ADD CONSTRAINT `FK_recording_feedback_alert` FOREIGN KEY (`alert_id`) REFERENCES `recording_alerts`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
    await q.query('ALTER TABLE `recording_alerts` ADD `seen_note` varchar(500) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `recording_alerts` DROP COLUMN `seen_note`');
    await q.query('ALTER TABLE `recording_feedback` DROP FOREIGN KEY `FK_recording_feedback_alert`');
    await q.query('DROP INDEX `IDX_recording_feedback_alert` ON `recording_feedback`');
    // notes on alerts have no recording to stay attached to
    await q.query('DELETE FROM `recording_feedback` WHERE `recording_id` IS NULL');
    await q.query('ALTER TABLE `recording_feedback` DROP COLUMN `alert_id`');
    await q.query('ALTER TABLE `recording_feedback` DROP FOREIGN KEY `FK_recording_feedback_recording`');
    await q.query('ALTER TABLE `recording_feedback` MODIFY `recording_id` bigint UNSIGNED NOT NULL');
    await q.query('ALTER TABLE `recording_feedback` ADD CONSTRAINT `FK_recording_feedback_recording` FOREIGN KEY (`recording_id`) REFERENCES `call_recordings`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }
}

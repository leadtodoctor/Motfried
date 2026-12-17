import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `meeting_requests`: «احجز موعدًا» on a company's billing page when no plan fits it. The company's admin picks a day
 * and a time (Cairo), the platform admin sees it with the company's contacts, holds the meeting and then gives the
 * company a plan of its own. status: new → confirmed → done, or cancelled (by either side).
 */
export class MeetingRequests1799500000001 implements MigrationInterface {
  name = 'MeetingRequests1799500000001';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'meeting_requests'");
    if (has.length) return;
    await q.query(
      "CREATE TABLE `meeting_requests` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `meeting_date` date NOT NULL, `meeting_time` char(5) NOT NULL, `contact_phone` varchar(30) NULL, `note` text NULL, `status` varchar(20) NOT NULL DEFAULT 'new', `admin_note` text NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NULL, INDEX `IDX_meeting_requests_status` (`status`, `meeting_date`), INDEX `IDX_meeting_requests_company` (`company_id`, `created_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await q.query('ALTER TABLE `meeting_requests` ADD CONSTRAINT `FK_meeting_requests_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `meeting_requests` DROP FOREIGN KEY `FK_meeting_requests_company`');
    await q.query('DROP TABLE `meeting_requests`');
  }
}

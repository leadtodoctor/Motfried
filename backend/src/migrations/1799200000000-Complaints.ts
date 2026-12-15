import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `complaints`: «الشكاوى والاقتراحات» sent from the app by a company's employee (a problem in the app, a general
 * problem or a suggestion), with an optional picture kept in the bucket (image_key), read and handled by the platform
 * admin: status new → reviewing → done, and the admin's own note.
 */
export class Complaints1799200000000 implements MigrationInterface {
  name = 'Complaints1799200000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'complaints'");
    if (has.length) return;
    await q.query(
      "CREATE TABLE `complaints` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `kind` varchar(20) NOT NULL DEFAULT 'app', `body` text NOT NULL, `image_key` varchar(255) NULL, `app_version` varchar(30) NULL, `status` varchar(20) NOT NULL DEFAULT 'new', `admin_note` text NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NULL, INDEX `IDX_complaints_status` (`status`, `created_at`), INDEX `IDX_complaints_company` (`company_id`, `created_at`), INDEX `IDX_complaints_user` (`user_id`, `created_at`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await q.query('ALTER TABLE `complaints` ADD CONSTRAINT `FK_complaints_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `complaints` DROP FOREIGN KEY `FK_complaints_company`');
    await q.query('DROP TABLE `complaints`');
  }
}

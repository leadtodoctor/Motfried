import { MigrationInterface, QueryRunner } from 'typeorm';

/** Phase 4c: the clinic's own read-only page (one link and password per doctor). */
export class ClinicPortal1794200000000 implements MigrationInterface {
  name = 'ClinicPortal1794200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `clinic_portals` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `doctor_id` bigint UNSIGNED NOT NULL, `slug` varchar(60) NOT NULL, `password_hash` varchar(255) NOT NULL, `enabled` tinyint NOT NULL DEFAULT 1, `token_version` int UNSIGNED NOT NULL DEFAULT 0, `last_seen_at` datetime(3) NULL, `updated_by` varchar(36) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `UQ_clinic_portals_doctor` (`company_id`, `doctor_id`), UNIQUE INDEX `UQ_clinic_portals_slug` (`slug`), PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await q.query('ALTER TABLE `clinic_portals` ADD CONSTRAINT `FK_clinic_portals_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `clinic_portals` DROP FOREIGN KEY `FK_clinic_portals_company`');
    await q.query('DROP TABLE `clinic_portals`');
  }
}

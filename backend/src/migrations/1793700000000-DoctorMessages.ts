import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Doctor messages on the rebuilt domain: the ready-made WhatsApp texts a clinic gives its reps, keyed by the unit (doctor)
 * with the composite company foreign key like every other domain table. The port-era table lives on as spec_doctor_messages.
 */
export class DoctorMessages1793700000000 implements MigrationInterface {
  name = 'DoctorMessages1793700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "CREATE TABLE `doctor_messages` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `doctor_id` bigint UNSIGNED NOT NULL, `title` varchar(255) NOT NULL, `body` text NOT NULL, `sort_order` int NOT NULL DEFAULT '0', `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_doctor_messages_doctor_sort` (`company_id`, `doctor_id`, `sort_order`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await queryRunner.query('ALTER TABLE `doctor_messages` ADD CONSTRAINT `FK_doctor_messages_company` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE NO ACTION');
    await queryRunner.query('ALTER TABLE `doctor_messages` ADD CONSTRAINT `FK_doctor_messages_doctor` FOREIGN KEY (`company_id`, `doctor_id`) REFERENCES `doctors`(`company_id`,`id`) ON DELETE CASCADE ON UPDATE NO ACTION');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `doctor_messages` DROP FOREIGN KEY `FK_doctor_messages_doctor`');
    await queryRunner.query('ALTER TABLE `doctor_messages` DROP FOREIGN KEY `FK_doctor_messages_company`');
    await queryRunner.query('DROP INDEX `IDX_doctor_messages_doctor_sort` ON `doctor_messages`');
    await queryRunner.query('DROP TABLE `doctor_messages`');
  }
}

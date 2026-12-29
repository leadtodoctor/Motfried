import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `lead_doctor_changes`: each time a rep moved a client from one doctor to another («تغيير الطبيب»), who did it and
 * when. The names are kept as written then, so the line stays readable after a doctor is renamed or deleted.
 * `new_lead_id` is the version made for the new doctor when the client had already visited the earlier one.
 */
export class LeadDoctorChanges1800200000000 implements MigrationInterface {
  name = 'LeadDoctorChanges1800200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE IF NOT EXISTS `lead_doctor_changes` (' +
        '`id` bigint unsigned NOT NULL AUTO_INCREMENT, ' +
        '`company_id` varchar(36) NOT NULL, ' +
        '`lead_id` bigint unsigned NOT NULL, ' +
        '`new_lead_id` bigint unsigned NULL, ' +
        '`from_doctor_id` bigint unsigned NULL, ' +
        '`from_name` varchar(255) NULL, ' +
        '`to_doctor_id` bigint unsigned NOT NULL, ' +
        '`to_name` varchar(255) NOT NULL, ' +
        '`user_id` varchar(255) NOT NULL, ' +
        '`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`id`), ' +
        'INDEX `IDX_lead_doctor_changes_lead` (`company_id`, `lead_id`), ' +
        'INDEX `IDX_lead_doctor_changes_new_lead` (`company_id`, `new_lead_id`)' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS `lead_doctor_changes`');
  }
}

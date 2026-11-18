import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A rep's link to a doctor can name one campaign of that doctor: the rep then draws only that campaign's leads (no campaign:
 * the whole doctor, as before). The same doctor may now sit in two slots with two different campaigns, so the one-row-per-doctor
 * key goes; the service refuses the same doctor-and-campaign twice.
 */
export class LinkCampaign1795100000000 implements MigrationInterface {
  name = 'LinkCampaign1795100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `user_doctors` ADD `campaign_id` bigint NULL');
    // the doctor's foreign key needs an index that starts with (company_id, doctor_id) once the unique key is gone
    await q.query('CREATE INDEX `IDX_user_doctors_doctor` ON `user_doctors` (`company_id`, `doctor_id`)');
    await q.query('ALTER TABLE `user_doctors` DROP INDEX `UQ_user_doctors_user_doctor`');
  }

  public async down(q: QueryRunner): Promise<void> {
    // a doctor linked twice to one rep (two campaigns) keeps its first slot only
    await q.query(
      'DELETE ud FROM user_doctors ud JOIN user_doctors keep ON keep.company_id = ud.company_id AND keep.user_id = ud.user_id AND keep.doctor_id = ud.doctor_id AND keep.id < ud.id',
    );
    await q.query('ALTER TABLE `user_doctors` ADD CONSTRAINT `UQ_user_doctors_user_doctor` UNIQUE (`company_id`, `user_id`, `doctor_id`)');
    await q.query('DROP INDEX `IDX_user_doctors_doctor` ON `user_doctors`');
    await q.query('ALTER TABLE `user_doctors` DROP COLUMN `campaign_id`');
  }
}

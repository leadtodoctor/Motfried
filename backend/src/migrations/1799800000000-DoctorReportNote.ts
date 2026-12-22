import { MigrationInterface, QueryRunner } from 'typeorm';

/** `doctors.report_note`: what a manager writes in «ملاحظات» under the doctor's report, kept for every manager and device. */
export class DoctorReportNote1799800000000 implements MigrationInterface {
  name = 'DoctorReportNote1799800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctors` ADD `report_note` text NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctors` DROP COLUMN `report_note`');
  }
}

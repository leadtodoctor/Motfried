import { MigrationInterface, QueryRunner } from 'typeorm';

/** A doctor's (or agent's) profile: specialty, experience and a description, next to the name and contact numbers. */
export class DoctorProfile1795700000000 implements MigrationInterface {
  name = 'DoctorProfile1795700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctors` ADD `specialty` varchar(150) NULL, ADD `experience` varchar(150) NULL, ADD `bio` text NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `doctors` DROP COLUMN `bio`, DROP COLUMN `experience`, DROP COLUMN `specialty`');
  }
}

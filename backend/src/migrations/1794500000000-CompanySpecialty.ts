import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What a company said about its field when it signed up:
 * - `specialty`: the clinic type (dentistry, cardiology...) for companies on the clinic template.
 * - `industry_label`: the field's name, typed by the owner, for companies that chose "مجال تاني".
 * Additive and nullable: existing companies are untouched; `down` drops only what `up` added.
 */
export class CompanySpecialty1794500000000 implements MigrationInterface {
  name = 'CompanySpecialty1794500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('companies', 'specialty'))) {
      await queryRunner.query(`ALTER TABLE \`companies\` ADD \`specialty\` varchar(40) NULL`);
    }
    if (!(await queryRunner.hasColumn('companies', 'industry_label'))) {
      await queryRunner.query(`ALTER TABLE \`companies\` ADD \`industry_label\` varchar(100) NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`companies\` DROP COLUMN \`industry_label\``);
    await queryRunner.query(`ALTER TABLE \`companies\` DROP COLUMN \`specialty\``);
  }
}

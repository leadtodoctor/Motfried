import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «حسابات العيادات»: what each unit pays the company. fin_clinic_terms is one row per unit (a monthly retainer, a bonus per
 * case whose plan started, the day of the month it pays, when the deal began and stopped); fin_clinic_collections marks
 * one month's due date as collected, with the amount actually received.
 */
export class ClinicRevenue1797200000000 implements MigrationInterface {
  name = 'ClinicRevenue1797200000000';

  public async up(q: QueryRunner): Promise<void> {
    const now = 'datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)';
    await q.query(
      `CREATE TABLE \`fin_clinic_terms\` (\`company_id\` varchar(36) NOT NULL, \`doctor_id\` bigint UNSIGNED NOT NULL, \`retainer\` decimal(12,2) NOT NULL DEFAULT '0.00', \`case_bonus\` decimal(12,2) NOT NULL DEFAULT '0.00', \`billing_day\` tinyint UNSIGNED NOT NULL DEFAULT 1, \`joined_on\` varchar(10) NULL, \`stopped_on\` varchar(10) NULL, \`notes\` varchar(500) NULL, \`updated_by\` varchar(36) NULL, \`created_at\` ${now}, \`updated_at\` ${now}, PRIMARY KEY (\`company_id\`, \`doctor_id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`fin_clinic_collections\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`company_id\` varchar(36) NOT NULL, \`doctor_id\` bigint UNSIGNED NOT NULL, \`due_on\` varchar(10) NOT NULL, \`amount\` decimal(12,2) NOT NULL DEFAULT '0.00', \`note\` varchar(300) NULL, \`collected_at\` ${now}, \`collected_by\` varchar(36) NULL, UNIQUE INDEX \`UQ_fin_clinic_collections_due\` (\`company_id\`, \`doctor_id\`, \`due_on\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `fin_clinic_collections`');
    await q.query('DROP TABLE `fin_clinic_terms`');
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/** Phase 4: the accounts (employees, cases, month lines) and the after-visit follow-up history. */
export class Finance1794000000000 implements MigrationInterface {
  name = 'Finance1794000000000';
  private static readonly TABLES = ['fin_employees', 'fin_cases', 'fin_payroll', 'fin_case_followups'];

  public async up(q: QueryRunner): Promise<void> {
    const now = 'datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)';
    await q.query(
      `CREATE TABLE \`fin_employees\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`company_id\` varchar(36) NOT NULL, \`user_id\` varchar(36) NULL, \`name\` varchar(100) NOT NULL, \`salary\` decimal(12,2) NULL, \`joined_on\` varchar(10) NULL, \`left_on\` varchar(10) NULL, \`status\` varchar(10) NOT NULL DEFAULT 'active', \`group_name\` varchar(60) NULL, \`bonus_per_case\` decimal(12,2) NULL, \`notes\` varchar(500) NULL, \`created_at\` ${now}, \`updated_at\` ${now}, UNIQUE INDEX \`UQ_fin_employees_user\` (\`company_id\`, \`user_id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`fin_cases\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`company_id\` varchar(36) NOT NULL, \`day\` varchar(10) NOT NULL, \`doctor_id\` bigint UNSIGNED NULL, \`clinic_name\` varchar(120) NULL, \`case_name\` varchar(200) NULL, \`phone\` varchar(40) NULL, \`employee_id\` bigint UNSIGNED NULL, \`employee_name\` varchar(100) NULL, \`arrived\` tinyint NOT NULL DEFAULT 1, \`plan_started\` tinyint NOT NULL DEFAULT 0, \`plan_started_on\` varchar(10) NULL, \`notes\` varchar(500) NULL, \`booking_id\` bigint UNSIGNED NULL, \`source\` varchar(10) NOT NULL DEFAULT 'manual', \`flags\` varchar(200) NULL, \`created_by\` varchar(36) NULL, \`bonus_paid_at\` datetime(3) NULL, \`followup_user_id\` varchar(36) NULL, \`followup_next_on\` varchar(10) NULL, \`followup_closed_at\` datetime(3) NULL, \`followup_closed_reason\` varchar(30) NULL, \`followup_reopened_at\` datetime(3) NULL, \`plan_reported_by\` varchar(36) NULL, \`created_at\` ${now}, \`updated_at\` ${now}, INDEX \`IDX_fin_cases_day\` (\`company_id\`, \`day\`), INDEX \`IDX_fin_cases_employee\` (\`company_id\`, \`employee_id\`, \`day\`), UNIQUE INDEX \`UQ_fin_cases_booking\` (\`company_id\`, \`booking_id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`fin_payroll\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`company_id\` varchar(36) NOT NULL, \`month\` varchar(7) NOT NULL, \`employee_id\` bigint UNSIGNED NOT NULL, \`extra_bonus\` decimal(12,2) NOT NULL DEFAULT '0.00', \`extra_note\` varchar(200) NULL, \`salary_paid_at\` datetime(3) NULL, \`bonus_paid_at\` datetime(3) NULL, \`note\` varchar(300) NULL, \`updated_at\` ${now}, UNIQUE INDEX \`UQ_fin_payroll_month_employee\` (\`company_id\`, \`month\`, \`employee_id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`fin_case_followups\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`company_id\` varchar(36) NOT NULL, \`case_id\` bigint UNSIGNED NOT NULL, \`user_id\` varchar(36) NOT NULL, \`outcome\` varchar(20) NOT NULL, \`note\` varchar(300) NULL, \`next_on\` varchar(10) NULL, \`evidence\` varchar(20) NOT NULL DEFAULT 'manual', \`created_at\` ${now}, INDEX \`IDX_fin_case_followups_case\` (\`company_id\`, \`case_id\`, \`id\`), INDEX \`IDX_fin_case_followups_user\` (\`company_id\`, \`user_id\`, \`created_at\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    for (const t of Finance1794000000000.TABLES) {
      await q.query(`ALTER TABLE \`${t}\` ADD CONSTRAINT \`FK_${t}_company\` FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of [...Finance1794000000000.TABLES].reverse()) {
      await q.query(`ALTER TABLE \`${t}\` DROP FOREIGN KEY \`FK_${t}_company\``);
      await q.query(`DROP TABLE \`${t}\``);
    }
  }
}

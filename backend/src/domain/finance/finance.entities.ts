import { Column, Entity, Index, JoinColumn, ManyToOne, ValueTransformer } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, IdRef, UserRef, Utc, UtcNow } from '../columns';

export const decimalAsNumber: ValueTransformer = {
  to: (v?: number | null) => v,
  from: (v?: string | number | null) => (v === null || v === undefined ? v : Number(v)),
};

/** A person on the payroll: the system account when there is one (user_id), else just a name. */
@Entity('fin_employees')
@Index('UQ_fin_employees_user', ['company_id', 'user_id'], { unique: true })
export class FinEmployee {
  @IdPk() id: number;
  @CompanyRef() company_id: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_fin_employees_company' })
  company: Company;
  @UserRef('user_id', true) user_id: string | null;
  @Column({ length: 100 }) name: string;
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true, transformer: decimalAsNumber }) salary: number | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) joined_on: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) left_on: string | null;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status: 'active' | 'stopped';
  @Column({ type: 'varchar', length: 60, nullable: true }) group_name: string | null;
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true, transformer: decimalAsNumber }) bonus_per_case: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes: string | null;
  @UtcNow('created_at') created_at: Date;
  @UtcNow('updated_at') updated_at: Date;
}

/**
 * A client who was (or was meant to be) examined, for the accounts: the bonus is earned when the plan starts. Written by
 * the system from a booking marked examined (source 'system', one per booking) or by hand.
 */
@Entity('fin_cases')
@Index('IDX_fin_cases_day', ['company_id', 'day'])
@Index('IDX_fin_cases_employee', ['company_id', 'employee_id', 'day'])
@Index('UQ_fin_cases_booking', ['company_id', 'booking_id'], { unique: true })
export class FinCase {
  @IdPk() id: number;
  @CompanyRef() company_id: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_fin_cases_company' })
  company: Company;
  @Column({ type: 'varchar', length: 10 }) day: string;
  @IdRef('doctor_id', true) doctor_id: number | null;
  /** The clinic as written when no doctor was chosen. */
  @Column({ type: 'varchar', length: 120, nullable: true }) clinic_name: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) case_name: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) phone: string | null;
  @IdRef('employee_id', true) employee_id: number | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) employee_name: string | null;
  @Column({ type: 'boolean', default: true }) arrived: boolean;
  @Column({ type: 'boolean', default: false }) plan_started: boolean;
  @Column({ type: 'varchar', length: 10, nullable: true }) plan_started_on: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes: string | null;
  @IdRef('booking_id', true) booking_id: number | null;
  @Column({ type: 'varchar', length: 10, default: 'manual' }) source: 'system' | 'manual' | 'import';
  /** Comma-separated marks worth a look (see FLAG_LABELS). */
  @Column({ type: 'varchar', length: 200, nullable: true }) flags: string | null;
  @UserRef('created_by', true) created_by: string | null;
  @Utc('bonus_paid_at', true) bonus_paid_at: Date | null;
  // after the visit: chasing the client who was examined and has not started
  @UserRef('followup_user_id', true) followup_user_id: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) followup_next_on: string | null;
  @Utc('followup_closed_at', true) followup_closed_at: Date | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) followup_closed_reason: string | null;
  @Utc('followup_reopened_at', true) followup_reopened_at: Date | null;
  /** When the holder's phone last showed the «a week without contact, call them» notification. */
  @Utc('followup_reminded_at', true) followup_reminded_at: Date | null;
  @UserRef('plan_reported_by', true) plan_reported_by: string | null;
  @UtcNow('created_at') created_at: Date;
  @UtcNow('updated_at') updated_at: Date;
}

/** One row per employee per month, only for what cannot be derived: an extra bonus, a note, and what went out. */
@Entity('fin_payroll')
@Index('UQ_fin_payroll_month_employee', ['company_id', 'month', 'employee_id'], { unique: true })
export class FinPayroll {
  @IdPk() id: number;
  @CompanyRef() company_id: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_fin_payroll_company' })
  company: Company;
  @Column({ type: 'varchar', length: 7 }) month: string;
  @IdRef('employee_id') employee_id: number;
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0, transformer: decimalAsNumber }) extra_bonus: number;
  @Column({ type: 'varchar', length: 200, nullable: true }) extra_note: string | null;
  @Utc('salary_paid_at', true) salary_paid_at: Date | null;
  @Utc('bonus_paid_at', true) bonus_paid_at: Date | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) note: string | null;
  @UtcNow('updated_at') updated_at: Date;
}

/** Every ring a rep made about a case, with the evidence behind what the client said. */
@Entity('fin_case_followups')
@Index('IDX_fin_case_followups_case', ['company_id', 'case_id', 'id'])
@Index('IDX_fin_case_followups_user', ['company_id', 'user_id', 'created_at'])
export class FinCaseFollowup {
  @IdPk() id: number;
  @CompanyRef() company_id: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_fin_case_followups_company' })
  company: Company;
  @IdRef('case_id') case_id: number;
  @UserRef('user_id') user_id: string;
  /** will_start | undecided | no_answer | started | not_continuing */
  @Column({ type: 'varchar', length: 20 }) outcome: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) note: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) next_on: string | null;
  /** 'call' when the phone's log backs it, 'whatsapp'/... in writing, 'manual' when nothing does. */
  @Column({ type: 'varchar', length: 20, default: 'manual' }) evidence: string;
  @UtcNow('created_at') created_at: Date;
}

export const FINANCE_ENTITIES = [FinEmployee, FinCase, FinPayroll, FinCaseFollowup];

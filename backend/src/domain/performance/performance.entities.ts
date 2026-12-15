import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, UserRef, UtcNow } from '../columns';

/** What a rep's phone reports for one Cairo day. Counts only ever grow within a day (see PerformanceService.saveDailyStats). */
@Entity('daily_stats')
export class DailyStat {
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'company_id' }) company_id: string;
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'user_id' }) user_id: string;
  @PrimaryColumn({ type: 'varchar', length: 10 }) stat_date: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_daily_stats_company' })
  company: Company;

  @Column({ type: 'int', unsigned: true, default: 0 }) answered_count: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) no_answer_count: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) talk_seconds: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) active_work_seconds: number;
  @Column({ type: 'varchar', length: 40, nullable: true }) work_start_at: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) work_end_at: string | null;
  @Column({ type: 'int', unsigned: true, default: 0 }) incoming_count: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) outgoing_count: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) missed_count: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) incoming_talk_seconds: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) ring_seconds_total: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) ring_sample_count: number;
  /** Ring + talk with overlapping calls once; the ring over every call; ring + talk of calls placed / received. */
  @Column({ type: 'int', unsigned: true, default: 0 }) line_seconds: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) ring_all_seconds: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) outgoing_line_seconds: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) incoming_line_seconds: number;
  /** Counted over calls with the company's leads only (app 1.0.106 on, or worked out here from the synced calls). */
  @Column({ type: 'tinyint', default: 0 }) leads_only: number;
  @UtcNow('updated_at') updated_at: Date;
}

/** The standing daily target of a rep (null = no target on that measure). */
@Entity('rep_targets')
export class RepTarget {
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'company_id' }) company_id: string;
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'user_id' }) user_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_rep_targets_company' })
  company: Company;

  @Column({ type: 'int', unsigned: true, nullable: true }) calls_target: number | null;
  @Column({ type: 'int', unsigned: true, nullable: true }) minutes_target: number | null;
  @UtcNow('updated_at') updated_at: Date;
  @UserRef('updated_by', true) updated_by: string | null;
}

/** Every target a rep has had and from which Cairo day: a day's badge is judged against the target in force on it. */
@Entity('rep_target_history')
@Index('IDX_rep_target_history_user_day', ['company_id', 'user_id', 'effective_from'])
export class RepTargetHistory {
  @IdPk() id: number;
  @CompanyRef() company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_rep_target_history_company' })
  company: Company;

  @UserRef('user_id') user_id: string;
  @Column({ type: 'int', unsigned: true, nullable: true }) calls_target: number | null;
  @Column({ type: 'int', unsigned: true, nullable: true }) minutes_target: number | null;
  @Column({ type: 'varchar', length: 10 }) effective_from: string;
  @UserRef('set_by', true) set_by: string | null;
  @UtcNow('created_at') created_at: Date;
}

export const ATTENDANCE_KINDS = ['absent', 'leave', 'permission'] as const;

/** A recorded absence, approved leave, or permission to be away for part of a day; one per rep per day. */
@Entity('attendance_records')
@Index('UQ_attendance_user_day', ['company_id', 'user_id', 'on_date'], { unique: true })
export class AttendanceRecord {
  @IdPk() id: number;
  @CompanyRef() company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_attendance_company' })
  company: Company;

  @UserRef('user_id') user_id: string;
  @Column({ type: 'varchar', length: 10 }) on_date: string;
  @Column({ type: 'varchar', length: 12 }) kind: (typeof ATTENDANCE_KINDS)[number];
  @Column({ type: 'varchar', length: 5, nullable: true }) from_time: string | null;
  @Column({ type: 'varchar', length: 5, nullable: true }) to_time: string | null;
  @Column({ type: 'boolean', default: true }) approved: boolean;
  @Column({ type: 'varchar', length: 500, nullable: true }) note: string | null;
  @UserRef('recorded_by', true) recorded_by: string | null;
  @UtcNow('created_at') created_at: Date;
}

export const BADGE_OVERRIDE_STATUSES = ['good', 'bad', 'exempt'] as const;

/** An admin's final word on one rep's one day. */
@Entity('badge_overrides')
@Index('UQ_badge_overrides_user_day', ['company_id', 'user_id', 'on_date'], { unique: true })
export class BadgeOverride {
  @IdPk() id: number;
  @CompanyRef() company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_badge_overrides_company' })
  company: Company;

  @UserRef('user_id') user_id: string;
  @Column({ type: 'varchar', length: 10 }) on_date: string;
  @Column({ type: 'varchar', length: 500 }) reason: string;
  @Column({ type: 'varchar', length: 10, default: 'exempt' }) status: (typeof BADGE_OVERRIDE_STATUSES)[number];
  @UserRef('recorded_by', true) recorded_by: string | null;
  @UtcNow('created_at') created_at: Date;
}

export const PERFORMANCE_ENTITIES = [DailyStat, RepTarget, RepTargetHistory, AttendanceRecord, BadgeOverride];

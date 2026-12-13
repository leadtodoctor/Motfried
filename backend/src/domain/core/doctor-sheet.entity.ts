import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, IdRef, Utc, UtcNow } from '../columns';
import { Campaign } from './campaign.entity';
import { Doctor } from './doctor.entity';

/** A Google Sheet a doctor's leads arrive in. The poller reads it every `interval_minutes` and adds the new numbers to the pool. */
@Entity('doctor_sheets')
@Index('IDX_doctor_sheets_due', ['enabled', 'next_poll_at'])
@Index('IDX_doctor_sheets_doctor', ['company_id', 'doctor_id'])
export class DoctorSheet {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_doctor_sheets_company' })
  company: Company;

  /** NULL for a sheet of a several-doctor campaign. */
  @IdRef('doctor_id', true)
  doctor_id: number | null;

  @ManyToOne(() => Doctor, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_doctor_sheets_doctor' },
    { name: 'doctor_id', referencedColumnName: 'id' },
  ])
  doctor: Doctor;

  @IdRef('campaign_id')
  campaign_id: number;

  @ManyToOne(() => Campaign, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_doctor_sheets_campaign' },
    { name: 'campaign_id', referencedColumnName: 'id' },
  ])
  campaign: Campaign;

  @Column({ length: 255 })
  label: string;

  @Column({ type: 'varchar', length: 1000 })
  sheet_url: string;

  /** The column mapping chosen when the sheet was added (ColumnMap as JSON). */
  @Column({ type: 'text' })
  columns_json: string;

  @IdRef('service_id', true)
  service_id: number | null;

  @Column({ type: 'int', unsigned: true, default: 30 })
  interval_minutes: number;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Utc('next_poll_at', true)
  next_poll_at: Date | null;

  @Utc('last_polled_at', true)
  last_polled_at: Date | null;

  /** The first read that kept repeat registrations (lead_returns); before it, old rows are recorded without acting. */
  @Utc('returns_since', true)
  returns_since: Date | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  last_status: 'ok' | 'error' | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  last_message: string | null;

  @Column({ type: 'int', unsigned: true, default: 0 })
  last_added: number;

  @Column({ type: 'int', unsigned: true, default: 0 })
  total_added: number;

  /** The column the system writes each lead's state into (created at the end of the header row when the sheet has none). */
  @Column({ type: 'varchar', length: 100, default: 'حالة النظام' })
  status_column: string;

  /** Whether the system writes back into the sheet (needs the platform's service account to be an editor of it). */
  @Column({ type: 'boolean', default: false })
  write_back: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  write_error: string | null;

  @Utc('last_written_at', true)
  last_written_at: Date | null;

  @UtcNow('created_at')
  created_at: Date;
}

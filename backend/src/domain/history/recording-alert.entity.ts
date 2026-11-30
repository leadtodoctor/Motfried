import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { bigintAsNumber, CompanyRef, IdPk, IdRef, UserRef, Utc, UtcNow } from '../columns';

/**
 * An answered call with a lead (from the synced call log) whose recording never reached the server, shown to the CRM
 * Admin. Made by RecordingAlertsJob, closed by it when the recording arrives (resolved_at) or by the admin (seen_at).
 */
@Entity('recording_alerts')
@Unique('UQ_recording_alerts_call', ['call_log_id'])
@Index('IDX_recording_alerts_open', ['company_id', 'resolved_at', 'seen_at'])
export class RecordingAlert {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_recording_alerts_company' })
  company: Company;

  @UserRef('user_id')
  user_id: string;

  @IdRef('lead_id', true)
  lead_id: number | null;

  @IdRef('call_log_id')
  call_log_id: number;

  @Column({ type: 'bigint', unsigned: true, name: 'device_call_id', nullable: true, transformer: bigintAsNumber })
  device_call_id: number | null;

  @Column({ length: 30 })
  phone_number: string;

  @Column({ type: 'bigint', unsigned: true, name: 'occurred_at', transformer: bigintAsNumber })
  occurred_at: number;

  @Column({ type: 'int', unsigned: true, default: 0 })
  duration_seconds: number;

  @UtcNow('created_at')
  created_at: Date;

  @Utc('resolved_at', true)
  resolved_at: Date | null;

  @Utc('seen_at', true)
  seen_at: Date | null;

  @UserRef('seen_by', true)
  seen_by: string | null;
}

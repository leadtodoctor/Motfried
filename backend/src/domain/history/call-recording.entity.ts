import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { bigintAsNumber, CompanyRef, IdPk, IdRef, UserRef, UtcNow } from '../columns';

/**
 * The audio of one call a rep made, uploaded by the app after the call. Only the row lives here; the file sits in the
 * private Railway Bucket under the object key kept in file_key (recordings/<company>/<rep>/<file>). One recording per phone call (the phone's own call id),
 * so an upload the app repeats is recognised and not stored twice.
 */
@Entity('call_recordings')
@Unique('UQ_call_recordings_device', ['company_id', 'user_id', 'device_call_id'])
@Index('IDX_call_recordings_company_time', ['company_id', 'occurred_at'])
export class CallRecording {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_call_recordings_company' })
  company: Company;

  @UserRef('user_id')
  user_id: string;

  /** The phone's own id for the call (its epoch in ms), as in the call log. */
  @Column({ type: 'bigint', name: 'device_call_id', transformer: bigintAsNumber })
  device_call_id: number;

  @Column({ length: 30 })
  phone_number: string;

  /** The lead whose number this call was to, matched when the file arrives; null when no lead carries the number. */
  @IdRef('lead_id', true)
  lead_id: number | null;

  @Column({ length: 10 })
  direction: string;

  @Column({ type: 'int', unsigned: true, default: 0 })
  duration_seconds: number;

  /** When the call happened, the phone's epoch in ms. */
  @Column({ type: 'bigint', name: 'occurred_at', transformer: bigintAsNumber })
  occurred_at: number;

  /** The stored file's name (a random id and the audio extension): never taken from the client. */
  @Column({ length: 64 })
  file_key: string;

  @Column({ length: 40 })
  mime: string;

  @Column({ type: 'bigint', unsigned: true, name: 'size_bytes', transformer: bigintAsNumber })
  size_bytes: number;

  @UtcNow('created_at')
  created_at: Date;
}

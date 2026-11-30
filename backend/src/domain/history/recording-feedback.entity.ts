import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { bigintAsNumber, CompanyRef, IdPk, IdRef, UserRef, Utc, UtcNow } from '../columns';
import { CallRecording } from './call-recording.entity';

/** The CRM Admin's note on one recorded call, delivered to the Setter who made it («ملاحظات الإدارة» in the app). */
@Entity('recording_feedback')
@Index('IDX_recording_feedback_setter', ['company_id', 'setter_user_id', 'read_at'])
@Index('IDX_recording_feedback_recording', ['recording_id'])
export class RecordingFeedback {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_recording_feedback_company' })
  company: Company;

  @Column({ type: 'bigint', unsigned: true, name: 'recording_id', transformer: bigintAsNumber })
  recording_id: number;

  @ManyToOne(() => CallRecording, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'recording_id', foreignKeyConstraintName: 'FK_recording_feedback_recording' })
  recording: CallRecording;

  @UserRef('author_user_id')
  author_user_id: string;

  @UserRef('setter_user_id')
  setter_user_id: string;

  @IdRef('lead_id', true)
  lead_id: number | null;

  @Column({ type: 'text' })
  body: string;

  @UtcNow('created_at')
  created_at: Date;

  @Utc('read_at', true)
  read_at: Date | null;
}

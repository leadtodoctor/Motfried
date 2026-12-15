import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, UserRef, Utc, UtcNow } from '../columns';

/** One complaint or suggestion sent from the app («الشكاوى والاقتراحات»), handled by the platform admin. */
@Entity('complaints')
@Index('IDX_complaints_status', ['status', 'created_at'])
@Index('IDX_complaints_company', ['company_id', 'created_at'])
@Index('IDX_complaints_user', ['user_id', 'created_at'])
export class Complaint {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_complaints_company' })
  company: Company;

  @UserRef('user_id')
  user_id: string;

  /** app (a problem in the app), general (any other problem) or suggestion. */
  @Column({ type: 'varchar', length: 20, default: 'app' })
  kind: string;

  @Column({ type: 'text' })
  body: string;

  /** The picture's key in the bucket: complaints/<company>/<random>.<ext>. */
  @Column({ type: 'varchar', length: 255, name: 'image_key', nullable: true })
  image_key: string | null;

  @Column({ type: 'varchar', length: 30, name: 'app_version', nullable: true })
  app_version: string | null;

  /** new, reviewing or done. */
  @Column({ type: 'varchar', length: 20, default: 'new' })
  status: string;

  @Column({ type: 'text', name: 'admin_note', nullable: true })
  admin_note: string | null;

  @UtcNow('created_at')
  created_at: Date;

  @Utc('updated_at', true)
  updated_at: Date | null;
}

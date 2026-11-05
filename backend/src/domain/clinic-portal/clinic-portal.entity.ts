import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, IdRef, UserRef, Utc, UtcNow } from '../columns';

/**
 * A clinic's own read-only page: one per doctor, at /clinic/<slug>, behind a password the dashboard sets. `slug` is the
 * random address the link was issued with; the doctor's readable slug opens the same page. Both are unique across companies.
 */
@Entity('clinic_portals')
@Index('UQ_clinic_portals_doctor', ['company_id', 'doctor_id'], { unique: true })
@Index('UQ_clinic_portals_slug', ['slug'], { unique: true })
export class ClinicPortal {
  @IdPk() id: number;
  @CompanyRef() company_id: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_clinic_portals_company' })
  company: Company;
  @IdRef('doctor_id') doctor_id: number;
  @Column({ type: 'varchar', length: 60 }) slug: string;
  @Column({ type: 'varchar', length: 255 }) password_hash: string;
  @Column({ type: 'boolean', default: true }) enabled: boolean;
  /** Bumped on a new password, a stop or a new link: every open session of the clinic ends. */
  @Column({ type: 'int', unsigned: true, default: 0 }) token_version: number;
  @Utc('last_seen_at', true) last_seen_at: Date | null;
  @UserRef('updated_by', true) updated_by: string | null;
  @UtcNow('created_at') created_at: Date;
  @UtcNow('updated_at') updated_at: Date;
}

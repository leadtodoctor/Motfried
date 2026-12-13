import { Column, Entity, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, IdRef, UtcNow } from '../columns';
import { Doctor } from './doctor.entity';

/**
 * An ad campaign; the unit sheets are uploaded into. A one-doctor campaign has its doctor here; a campaign of several
 * doctors (or of every doctor, `all_doctors`) has none: its doctors are in campaign_doctors and each lead's doctor is
 * chosen at booking (leads.doctor_id).
 */
@Entity('campaigns')
@Unique('UQ_campaigns_company_id_id', ['company_id', 'id'])
export class Campaign {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_campaigns_company' })
  company: Company;

  @IdRef('doctor_id', true)
  doctor_id: number | null;

  @ManyToOne(() => Doctor, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn(
    [
      { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_campaigns_doctor' },
      { name: 'doctor_id', referencedColumnName: 'id' },
    ],
  )
  doctor: Doctor;

  @Column({ length: 255 })
  name: string;

  /** The service the campaign advertises; new leads of the campaign take it. */
  @IdRef('service_id', true)
  service_id: number | null;

  /** Covers every doctor of the company, present and future (no campaign_doctors rows needed). */
  @Column({ type: 'boolean', default: false })
  all_doctors: boolean;

  /** The campaign's public registration link (/f/:form_slug); NULL until the link is made. */
  @Column({ type: 'varchar', length: 24, nullable: true })
  form_slug: string | null;

  @Column({ type: 'boolean', default: true })
  form_enabled: boolean;

  /** Marked active or inactive by hand on the campaigns page; a label and a filter, it changes nothing else. */
  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** The campaign's part of its readable registration link (/<company>/<campaign>), unique in its company. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  path_slug: string | null;

  /** Working hours for this campaign's bookings, 'HH:mm'; NULL = the doctor's own. */
  @Column({ type: 'varchar', length: 5, nullable: true })
  work_start: string | null;

  @Column({ type: 'varchar', length: 5, nullable: true })
  work_end: string | null;

  @UtcNow('created_at')
  created_at: Date;
}

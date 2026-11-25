import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyMembership } from '../../modules/company-memberships/entities/company-membership.entity';
import { CompanyRef, IdPk, IdRef, UserRef } from '../columns';
import { Doctor } from './doctor.entity';

export const DOCTOR_RANKS = ['primary', 'secondary', 'tertiary'] as const;
export type DoctorRank = (typeof DOCTOR_RANKS)[number];

/**
 * A rep's link to a doctor, optionally narrowed to one of its campaigns. Replaces the three columns on the original users
 * table while keeping the structural ceiling: one row per rank, so a fourth link cannot exist. The same doctor may sit in two
 * slots with two different campaigns; the service refuses the same doctor-and-campaign twice.
 */
@Entity('user_doctors')
@Unique('UQ_user_doctors_user_rank', ['company_id', 'user_id', 'rank'])
@Index('IDX_user_doctors_doctor', ['company_id', 'doctor_id'])
export class UserDoctor {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_user_doctors_company' })
  company: Company;

  @UserRef('user_id')
  user_id: string;

  @ManyToOne(() => CompanyMembership, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_user_doctors_member' },
    { name: 'user_id', referencedColumnName: 'user_id' },
  ])
  member: CompanyMembership;

  /** NULL for a link to a several-doctor campaign (campaign_id then names it). */
  @IdRef('doctor_id', true)
  doctor_id: number | null;

  @ManyToOne(() => Doctor, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_user_doctors_doctor' },
    { name: 'doctor_id', referencedColumnName: 'id' },
  ])
  doctor: Doctor;

  /** Only this campaign's leads are drawn through this link; null = every campaign of the doctor. */
  @IdRef('campaign_id', true)
  campaign_id: number | null;

  @Column({ type: 'enum', enum: DOCTOR_RANKS })
  rank: DoctorRank;
}

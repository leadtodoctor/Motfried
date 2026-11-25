import { Column, Entity, Index, Unique } from 'typeorm';
import { CompanyRef, IdPk, UtcNow } from '../columns';

/**
 * What a status does in the system: one of the outcomes the lifecycle knows. A company may give many statuses one kind
 * ("كمّل الخطة" and "يفكر" can both be follow_up); the kind drives follow-ups, the pool and closing, the label is shown.
 */
export const STATUS_KINDS = ['no_answer', 'unreachable', 'very_interested', 'interested', 'follow_up', 'not_interested', 'won'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

/** A company's own lead status, picked by the Setter at the end of a call and counted in the campaign results. */
@Entity('lead_statuses')
@Unique('UQ_lead_statuses_company_id_id', ['company_id', 'id'])
@Index('IDX_lead_statuses_company', ['company_id', 'active', 'sort_order'])
export class LeadStatusDef {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @Column({ length: 60 })
  label: string;

  @Column({ type: 'varchar', length: 20 })
  kind: StatusKind;

  @Column({ type: 'varchar', length: 9, nullable: true })
  color: string | null;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @UtcNow('created_at')
  created_at: Date;

  @UtcNow('updated_at')
  updated_at: Date;
}

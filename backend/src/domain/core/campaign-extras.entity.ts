import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { bigintAsNumber, CompanyRef, IdPk, IdRef, Utc, UtcNow } from '../columns';
import { Campaign } from './campaign.entity';

const BIGINT_PK = { type: 'bigint', unsigned: true, transformer: bigintAsNumber } as const;

/** A doctor a several-doctor campaign books for. */
@Entity('campaign_doctors')
@Index('IDX_campaign_doctors_doctor', ['company_id', 'doctor_id'])
export class CampaignDoctor {
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'company_id' })
  company_id: string;

  @PrimaryColumn({ ...BIGINT_PK, name: 'campaign_id' } as any)
  campaign_id: number;

  @PrimaryColumn({ ...BIGINT_PK, name: 'doctor_id' } as any)
  doctor_id: number;

  @ManyToOne(() => Campaign, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_campaign_doctors_campaign' },
    { name: 'campaign_id', referencedColumnName: 'id' },
  ])
  campaign: Campaign;

  @UtcNow('created_at')
  created_at: Date;
}

/** One of a campaign's ready-made messages (booking confirmation, reminder, no answer…), with {{placeholders}}. */
@Entity('campaign_messages')
@Index('IDX_campaign_messages_campaign', ['company_id', 'campaign_id', 'sort_order'])
export class CampaignMessage {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @IdRef('campaign_id')
  campaign_id: number;

  @ManyToOne(() => Campaign, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_campaign_messages_campaign' },
    { name: 'campaign_id', referencedColumnName: 'id' },
  ])
  campaign: Campaign;

  /** Set: this doctor's own message for the campaign. NULL: the campaign's general message, for every doctor without his own. */
  @IdRef('doctor_id', true)
  doctor_id: number | null;

  @Column({ length: 255 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @UtcNow('created_at')
  created_at: Date;

  @UtcNow('updated_at')
  updated_at: Date;
}

/** The campaign's results page: a random link and a password; shows counts only, never a client's name or number. */
@Entity('campaign_portals')
export class CampaignPortal {
  @PrimaryColumn({ type: 'varchar', length: 36, name: 'company_id' })
  company_id: string;

  @PrimaryColumn({ ...BIGINT_PK, name: 'campaign_id' } as any)
  campaign_id: number;

  @ManyToOne(() => Campaign, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_campaign_portals_campaign' },
    { name: 'campaign_id', referencedColumnName: 'id' },
  ])
  campaign: Campaign;

  @Column({ type: 'varchar', length: 64, unique: true })
  slug: string;

  @Column({ type: 'varchar', length: 255 })
  password_hash: string;

  /** The same password sealed (common/security/link-password.ts), so the admin can see it again; NULL on older links. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  password_enc: string | null;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ type: 'int', default: 0 })
  token_version: number;

  @Utc('last_seen_at', true)
  last_seen_at: Date | null;

  @UtcNow('created_at')
  created_at: Date;

  @UtcNow('updated_at')
  updated_at: Date;

  @Column({ type: 'varchar', length: 36, nullable: true })
  updated_by: string | null;
}

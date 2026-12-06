import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { CompanyMembership } from '../../company-memberships/entities/company-membership.entity';
import { Subscription } from '../../subscriptions/entities/subscription.entity';
import { BillingCustomer } from '../../billing-customers/entities/billing-customer.entity';

export enum CompanyStatus {
  PENDING = 'pending',
  ACTIVE = 'active',
  INACTIVE = 'inactive',
  SUSPENDED = 'suspended',
}

@Entity('companies')
export class Company {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  /** The company's part of its campaigns' readable registration links (/<company>/<campaign>), unique on the site. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  path_slug: string | null;

  @Column({ name: 'type_company', length: 100, nullable: true })
  type_company: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ name: 'client_label', length: 100, nullable: true })
  client_label: string;

  @Column({ name: 'call_center_label', length: 100, nullable: true })
  call_center_label: string;

  @Column({ name: 'crm_manager_label', length: 100, nullable: true })
  crm_manager_label: string;

  @Column({ name: 'owner_user_id', nullable: true })
  owner_user_id: string;

  @Column({ length: 500, nullable: true })
  address: string;

  @Column({ name: 'phone_whatsapp', length: 30, nullable: true })
  phone_whatsapp: string;

  @Column({ name: 'phone_telephone', length: 30, nullable: true })
  phone_telephone: string;

  @Column({
    type: 'enum',
    enum: CompanyStatus,
    default: CompanyStatus.PENDING,
  })
  status: CompanyStatus;

  @Column({ name: 'social_links', type: 'json', nullable: true })
  social_links: Record<string, string>;

  /** The template the company's words and optional features come from (industry/industries.ts). */
  @Column({ length: 30, default: 'clinic' })
  industry: string;

  /** The clinic type (a key of industry/clinic-specialties.ts), asked at sign-up from clinic companies; NULL otherwise. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  specialty: string | null;

  /** The field's name as the owner typed it at sign-up when they chose "مجال تاني"; NULL otherwise. */
  @Column({ name: 'industry_label', type: 'varchar', length: 100, nullable: true })
  industry_label: string | null;

  /** The owner's own words, on top of the template. Only overrides are stored; NULL = none. */
  @Column({ type: 'json', nullable: true })
  terms: Record<string, string> | null;

  /** The owner's own feature switches, on top of the template. NULL = none. */
  @Column({ type: 'json', nullable: true })
  features: Record<string, boolean> | null;

  /** The owner's own icon per menu page ({ pageId: Material Symbols name }); a page not listed keeps its default. */
  @Column({ name: 'nav_icons', type: 'json', nullable: true })
  nav_icons: Record<string, string> | null;

  @Column({ name: 'logo_url', type: 'varchar', length: 1000, nullable: true })
  logo_url: string | null;

  @OneToMany(() => CompanyMembership, (m) => m.company)
  memberships: CompanyMembership[];

  @OneToMany(() => Subscription, (s) => s.company)
  subscriptions: Subscription[];

  @OneToMany(() => BillingCustomer, (b) => b.company)
  billing_customers: BillingCustomer[];

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;
}

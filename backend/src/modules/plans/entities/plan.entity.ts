import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { PlanPrice } from '../../plan-prices/entities/plan-price.entity';

@Entity('plans')
export class Plan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  @Column({ unique: true, length: 100 })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'json', nullable: true })
  features: Record<string, any>;

  @Column({ name: 'is_active', default: true })
  is_active: boolean;

  /**
   * «الباقة التجريبية»: every self-signed-up company starts on it. Never offered on the billing page and never bought or
   * renewed; the platform admin can still extend a company on it by hand. Set by the TrialPlan migration only.
   */
  @Column({ name: 'is_trial', default: false })
  is_trial: boolean;

  /**
   * A plan made for one company (such as an unlimited plan agreed with it): only that company sees it on its billing
   * page and only it can pay for it; it is left out of the public catalogue and never used for a trial. Null = a plan
   * every company can buy.
   */
  @Column({ name: 'company_id', type: 'varchar', length: 36, nullable: true })
  company_id: string | null;

  @OneToMany(() => PlanPrice, (pp) => pp.plan)
  plan_prices: PlanPrice[];

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;
}

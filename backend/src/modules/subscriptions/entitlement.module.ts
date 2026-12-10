import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Subscription } from './entities/subscription.entity';
import { Company } from '../companies/entities/company.entity';
import { EntitlementService } from './entitlement.service';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { PlanLimitsService } from './plan-limits.service';

/** Global so the SubscriptionGuard and the plan caps (PlanLimitsService) can be used anywhere without per-module wiring. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Subscription, Company])],
  providers: [EntitlementService, SubscriptionLifecycleService, PlanLimitsService],
  exports: [EntitlementService, SubscriptionLifecycleService, PlanLimitsService],
})
export class EntitlementModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Company } from '../companies/entities/company.entity';
import { CompanyMembership } from '../company-memberships/entities/company-membership.entity';
import { Lead } from '../../domain/core/lead.entity';
import { AuthModule } from '../auth/auth.module';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';
import { CallLogEntry } from '../../domain/history/call-log-entry.entity';
import { MobileCallLogController } from './call-log/mobile-call-log.controller';
import { MobileCallLogService } from './call-log/mobile-call-log.service';
import { MobileLeadsController } from './leads/mobile-leads.controller';
import { MobileLeadsService } from './leads/mobile-leads.service';
import { MobileLeadWritesController } from './leads/mobile-lead-writes.controller';
import { MobileLeadWritesService } from './leads/mobile-lead-writes.service';
import { ClaimController } from './claim/claim.controller';
import { ClaimService } from './claim/claim.service';
import { RepTodoService } from './claim/rep-todo.service';
import { EvidenceService } from './evidence/evidence.service';
import { MobileCallResultsController } from './call-results/mobile-call-results.controller';
import { MobileCallResultsService } from './call-results/mobile-call-results.service';
import { MobileBookingsController } from './bookings/mobile-bookings.controller';
import { MobileBookingsService } from './bookings/mobile-bookings.service';
import { MobilePerformanceController } from './performance/mobile-performance.controller';
import { NoWorkModule } from '../../features/no-work/no-work.module';
import { PerformanceModule } from '../../features/performance/performance.module';
import { PlanFollowupModule } from '../../features/plan-followup/plan-followup.module';
import { MobilePlanFollowupsController } from './plan-followups/mobile-plan-followups.controller';
import { MobilePlanFollowupsService } from './plan-followups/mobile-plan-followups.service';
import { AppReleaseModule } from '../../features/app-release/app-release.module';
import { MobileReleaseController } from './release/mobile-release.controller';
import { MobileFollowupsController } from './followups/mobile-followups.controller';
import { MobileFollowupsService } from './followups/mobile-followups.service';

/** The wire-compatible surface the Android app talks to (/api/mobile/*). */
@Module({
  imports: [TypeOrmModule.forFeature([User, Company, CompanyMembership, Lead, CallLogEntry]), AuthModule, PerformanceModule, NoWorkModule, PlanFollowupModule, AppReleaseModule],
  controllers: [MobileAuthController, MobileLeadsController, MobileLeadWritesController, MobileCallLogController, ClaimController, MobileCallResultsController, MobileBookingsController, MobileFollowupsController, MobilePlanFollowupsController, MobilePerformanceController, MobileReleaseController],
  providers: [MobileAuthService, MobileLeadsService, MobileLeadWritesService, MobileCallLogService, ClaimService, RepTodoService, EvidenceService, MobileCallResultsService, MobileBookingsService, MobileFollowupsService, MobilePlanFollowupsService],
})
export class MobileModule {}

import { Module } from '@nestjs/common';
import { ServicesModule } from '../../modules/services/services.module';
import { UsersModule } from '../../modules/users/users.module';
import { CallAnalyticsModule } from '../call-analytics/call-analytics.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ClinicsModule } from '../clinics/clinics.module';
import { DistributionModule } from '../distribution/distribution.module';
import { DoctorReportModule } from '../doctor-report/doctor-report.module';
import { LeadsModule } from '../leads/leads.module';
import { PerformanceModule } from '../performance/performance.module';
import { ReportsModule } from '../reports/reports.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AssistantFiles } from './assistant-files';
import { AssistantReads } from './assistant-reads';
import { AssistantTasks } from './assistant-tasks';
import { AssistantTools } from './assistant-tools';
import { AssistantController, PlatformAssistantCreditsController } from './assistant.controller';
import { AssistantCredits } from './assistant-credits';
import { AssistantExports } from './assistant-exports';
import { AssistantService } from './assistant.service';
import { LlmClient } from './llm.client';

@Module({
  imports: [
    CampaignsModule, ReportsModule, UploadsModule, DistributionModule, PerformanceModule, ClinicsModule, ServicesModule,
    UsersModule, LeadsModule, DoctorReportModule, CallAnalyticsModule,
  ],
  controllers: [AssistantController, PlatformAssistantCreditsController],
  providers: [AssistantService, AssistantCredits, AssistantExports, AssistantTools, AssistantReads, AssistantTasks, AssistantFiles, LlmClient],
})
export class AssistantModule {}

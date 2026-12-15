import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ReportsModule } from '../reports/reports.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AssistantFiles } from './assistant-files';
import { AssistantTools } from './assistant-tools';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { LlmClient } from './llm.client';

@Module({
  imports: [CampaignsModule, ReportsModule, UploadsModule],
  controllers: [AssistantController],
  providers: [AssistantService, AssistantTools, AssistantFiles, LlmClient],
})
export class AssistantModule {}

import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { PlanFollowupAdminService } from './plan-followup-admin.service';
import { PlanFollowupController } from './plan-followup.controller';
import { PlanFollowupService } from './plan-followup.service';
import { PlanLeadsService } from './plan-leads.service';

@Module({
  imports: [FinanceModule],
  controllers: [PlanFollowupController],
  providers: [PlanFollowupService, PlanFollowupAdminService, PlanLeadsService],
  exports: [PlanFollowupService],
})
export class PlanFollowupModule {}

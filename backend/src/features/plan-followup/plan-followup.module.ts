import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { PlanFollowupAdminService } from './plan-followup-admin.service';
import { PlanFollowupController } from './plan-followup.controller';
import { PlanFollowupService } from './plan-followup.service';

@Module({
  imports: [FinanceModule],
  controllers: [PlanFollowupController],
  providers: [PlanFollowupService, PlanFollowupAdminService],
  exports: [PlanFollowupService],
})
export class PlanFollowupModule {}

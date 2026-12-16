import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Campaign } from '../../domain/core/campaign.entity';
import { Lead } from '../../domain/core/lead.entity';
import { CompanyMembership } from '../../modules/company-memberships/entities/company-membership.entity';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';
import { LeadsBulkService } from './leads-bulk.service';
import { WorksheetController } from './worksheet.controller';
import { WorksheetService } from './worksheet.service';

@Module({
  imports: [TypeOrmModule.forFeature([Lead, Campaign, CompanyMembership])],
  controllers: [LeadsController, WorksheetController],
  providers: [LeadsService, LeadsBulkService, WorksheetService],
  exports: [LeadsService, LeadsBulkService],
})
export class LeadsModule {}

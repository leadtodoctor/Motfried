import { Module } from '@nestjs/common';
import { AuthModule } from '../../modules/auth/auth.module';
import { CampaignResultsController, CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

@Module({ imports: [AuthModule], controllers: [CampaignsController, CampaignResultsController], providers: [CampaignsService], exports: [CampaignsService] })
export class CampaignsModule {}

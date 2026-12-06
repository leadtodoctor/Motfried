import { Module } from '@nestjs/common';
import { CampaignFormController, CampaignPathFormController, PublicFormController } from './public-form.controller';
import { PublicFormService } from './public-form.service';

@Module({ controllers: [PublicFormController, CampaignPathFormController, CampaignFormController], providers: [PublicFormService] })
export class PublicFormModule {}

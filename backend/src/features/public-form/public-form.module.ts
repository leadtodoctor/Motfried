import { Module } from '@nestjs/common';
import { CampaignFormController, PublicFormController } from './public-form.controller';
import { PublicFormService } from './public-form.service';

@Module({ controllers: [PublicFormController, CampaignFormController], providers: [PublicFormService] })
export class PublicFormModule {}

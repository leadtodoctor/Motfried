import { Module } from '@nestjs/common';
import { PublicFormController } from './public-form.controller';
import { PublicFormService } from './public-form.service';

@Module({ controllers: [PublicFormController], providers: [PublicFormService] })
export class PublicFormModule {}

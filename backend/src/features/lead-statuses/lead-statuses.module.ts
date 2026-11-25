import { Global, Module } from '@nestjs/common';
import { LeadStatusesController } from './lead-statuses.controller';
import { LeadStatusesService } from './lead-statuses.service';

@Global()
@Module({ controllers: [LeadStatusesController], providers: [LeadStatusesService], exports: [LeadStatusesService] })
export class LeadStatusesModule {}

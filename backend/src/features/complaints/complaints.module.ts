import { Module } from '@nestjs/common';
import { MobileComplaintsController, PlatformComplaintsController } from './complaints.controller';
import { ComplaintsService } from './complaints.service';

@Module({ controllers: [MobileComplaintsController, PlatformComplaintsController], providers: [ComplaintsService] })
export class ComplaintsModule {}

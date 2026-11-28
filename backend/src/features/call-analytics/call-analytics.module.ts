import { Module } from '@nestjs/common';
import { CallAnalyticsController, MobileDeviceStatusController } from './call-analytics.controller';
import { CallAnalyticsService } from './call-analytics.service';

@Module({ controllers: [CallAnalyticsController, MobileDeviceStatusController], providers: [CallAnalyticsService] })
export class CallAnalyticsModule {}

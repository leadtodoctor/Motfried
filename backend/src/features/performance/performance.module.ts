import { Module } from '@nestjs/common';
import { PerformanceAdminService } from './performance-admin.service';
import { PerformanceController } from './performance.controller';
import { PerformanceService } from './performance.service';

@Module({
  controllers: [PerformanceController],
  providers: [PerformanceService, PerformanceAdminService],
  exports: [PerformanceService, PerformanceAdminService],
})
export class PerformanceModule {}

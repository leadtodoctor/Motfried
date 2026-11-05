import { Module } from '@nestjs/common';
import { DoctorReportController } from './doctor-report.controller';
import { DoctorReportService } from './doctor-report.service';
import { ReportAi } from './report-ai';

@Module({ controllers: [DoctorReportController], providers: [DoctorReportService, ReportAi] })
export class DoctorReportModule {}

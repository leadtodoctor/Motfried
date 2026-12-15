import { Module } from '@nestjs/common';
import { RepTodoService } from '../../modules/mobile/claim/rep-todo.service';
import { PerformanceModule } from '../performance/performance.module';
import { OverdueService } from './overdue.service';
import { OverviewService } from './overview.service';
import { RepsReportService } from './reps-report.service';
import { ReportsController } from './reports.controller';
import { TeamWatchService } from './team-watch.service';

@Module({ imports: [PerformanceModule], controllers: [ReportsController], providers: [OverdueService, OverviewService, RepsReportService, RepTodoService, TeamWatchService], exports: [OverviewService, RepsReportService, OverdueService] })
export class ReportsModule {}

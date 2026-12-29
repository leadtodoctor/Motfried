import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { OverdueQuery, OverdueService } from './overdue.service';
import { OverviewQuery, OverviewService } from './overview.service';
import { RepsReportService } from './reps-report.service';
import { TeamCallsQuery, TeamCallsService } from './team-calls.service';
import { TeamWatchQuery, TeamWatchService } from './team-watch.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The management dashboard and the per-rep reports; a team lead sees their own team only. */
@Controller()
@TenantApi()
export class ReportsController {
  constructor(private readonly overview: OverviewService, private readonly reps: RepsReportService, private readonly overdue: OverdueService, private readonly teamWatch: TeamWatchService, private readonly teamCalls: TeamCallsService) {}

  @Get('overview') @CachedRead(60) @RequirePermission('dashboard.view')
  summary(@Query() q: OverviewQuery, @Tenant() u: TenantPrincipal) { return this.overview.overview(u, q); }

  @Get('overview/day') @CachedRead(60) @RequirePermission('dashboard.view')
  day(@Query() q: OverviewQuery, @Tenant() u: TenantPrincipal) { return this.overview.day(u, q); }

  @Get('reps') @RequirePermission('reports.view')
  list(@Tenant() u: TenantPrincipal) { return this.reps.list(u); }

  @Get('reps/:id/monthly') @RequirePermission('reports.view')
  monthly(@Param('id', ParseUUIDPipe) id: string, @Query('month') month: string, @Tenant() u: TenantPrincipal) { return this.reps.monthly(u, id, month); }

  @Get('reps/:id/daily') @RequirePermission('reports.view')
  daily(@Param('id', ParseUUIDPipe) id: string, @Query('from') from: string, @Query('to') to: string, @Tenant() u: TenantPrincipal) { return this.reps.daily(u, id, from, to); }

  /** رقابة الفريق: the house rules checked day by day, and who broke each (team-watch.service.ts). */
  @Get('team-watch') @CachedRead(60) @RequirePermission('leads.manage')
  watch(@Query() q: TeamWatchQuery, @Tenant() u: TenantPrincipal) { return this.teamWatch.watch(u, q); }

  /** The leads each rep rang, how many times, and whether each lead's calls are used up (team-calls.service.ts). */
  @Get('team-watch/calls') @CachedRead(60) @RequirePermission('leads.manage')
  watchCalls(@Query() q: TeamCallsQuery, @Tenant() u: TenantPrincipal) { return this.teamCalls.list(u, q); }

  @Get('overdue-leads') @CachedRead(60) @RequirePermission('dashboard.view')
  overdueLeads(@Query() q: OverdueQuery, @Tenant() u: TenantPrincipal) { return this.overdue.list(u, q); }
}

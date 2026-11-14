import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { ApplyLinksDto, CallPolicyDto, RedistributeDto, ReturnToPoolDto, SetLinksDto, WeeklyOffDto } from './dto/distribution.dto';
import { LinksService } from './links.service';
import { DistributionService } from './distribution.service';
import { PoolReturnService } from './pool-return.service';

/** Manual distribution: who holds what, what waits in each pool, handing work over or back. */
@Controller()
@TenantApi()
export class DistributionController {
  constructor(private readonly service: DistributionService, private readonly links: LinksService, private readonly poolReturn: PoolReturnService) {}

  @Get('distribution/workload') @RequirePermission('leads.manage')
  workload(@Tenant() user: TenantPrincipal) { return this.service.workload(user); }

  @Get('distribution/pool') @RequirePermission('leads.manage')
  pool(@Tenant() user: TenantPrincipal) { return this.service.pool(user); }

  @Post('distribution/redistribute') @HttpCode(200) @RequirePermission('leads.manage')
  redistribute(@Body() dto: RedistributeDto, @Tenant() user: TenantPrincipal) { return this.service.redistribute(user, dto); }

  @Post('distribution/return-to-pool') @HttpCode(200) @RequirePermission('leads.manage')
  returnToPool(@Body() dto: ReturnToPoolDto, @Tenant() user: TenantPrincipal) { return this.service.returnToPool(user, dto); }

  @Get('distribution/unworked-claims') @RequirePermission('leads.manage')
  unworked(@Tenant() user: TenantPrincipal) { return this.service.unworkedClaims(user); }

  @Get('settings/weekly-off') @RequirePermission('leads.manage')
  weeklyOff(@Tenant() user: TenantPrincipal) { return this.service.weeklyOff(user); }

  @Put('settings/weekly-off') @RequirePermission('settings.manage')
  setWeeklyOff(@Body() dto: WeeklyOffDto, @Tenant() user: TenantPrincipal) { return this.service.setWeeklyOff(user, dto.days); }

  @Get('settings/call-policy') @RequirePermission('leads.manage')
  callPolicy(@Tenant() user: TenantPrincipal) { return this.service.callPolicy(user); }

  @Put('settings/call-policy') @RequirePermission('settings.manage')
  setCallPolicy(@Body() dto: CallPolicyDto, @Tenant() user: TenantPrincipal) { return this.service.setCallPolicy(user, dto); }

  @Get('distribution/assignments') @RequirePermission('leads.manage')
  assignments(@Tenant() user: TenantPrincipal) { return this.links.assignments(user); }

  @Put('distribution/reps/:id/doctors') @RequirePermission('leads.manage')
  setLinks(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetLinksDto, @Tenant() user: TenantPrincipal) { return this.links.setLinks(user, id, dto); }

  @Get('distribution/links/suggest') @RequirePermission('leads.manage')
  suggest(@Query('teamId') teamId: string, @Tenant() user: TenantPrincipal) { return this.links.suggest(user, teamId ? Number(teamId) : null); }

  @Post('distribution/links/apply') @HttpCode(200) @RequirePermission('leads.manage')
  apply(@Body() dto: ApplyLinksDto, @Tenant() user: TenantPrincipal) { return this.links.apply(user, dto?.teamId ?? null); }

  /** The end-of-day sweep on demand, for the caller's company (what the scheduler runs at midnight). */
  @Post('distribution/pool-return/run') @HttpCode(200) @RequirePermission('settings.manage')
  async runPoolReturn(@Tenant() user: TenantPrincipal) {
    const r = await this.poolReturn.sweep(tenantScope(user) as string, new Date(), true);
    return { ok: true, day: r.day, returned: r.returned, idle: r.idle, released: r.released ?? 0 };
  }
}

import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, UseFilters } from '@nestjs/common';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { PlanOutcomeDto, PlanStartedDto } from './dto/mobile-plan-followup.dto';
import { MobilePlanFollowupsService } from './mobile-plan-followups.service';

/** The rep's post-visit chase, on the legacy paths and shapes the Android app reads. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobilePlanFollowupsController {
  constructor(private readonly service: MobilePlanFollowupsService) {}

  @Get('my/plan-followups')
  list(@Query('tab') tab: string, @Query('q') q: string, @Tenant() user: TenantPrincipal) {
    return this.service.list(tenantScope(user) as string, user.id, tab, q);
  }

  @Post('my/plan-followups/:id/outcome') @HttpCode(200)
  outcome(@Param('id', ParseIntPipe) id: number, @Body() body: PlanOutcomeDto, @Tenant() user: TenantPrincipal) {
    return this.service.outcome(tenantScope(user) as string, user.id, id, body);
  }

  @Post('my/plan-cases/:id/started') @HttpCode(200)
  started(@Param('id', ParseIntPipe) id: number, @Body() body: PlanStartedDto, @Tenant() user: TenantPrincipal) {
    return this.service.started(tenantScope(user) as string, user.id, id, body?.started);
  }
}

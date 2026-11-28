import { Body, Controller, Get, HttpCode, Post, Query, Res, UseFilters } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { AnalyticsQuery, CallAnalyticsService } from './call-analytics.service';

/** Call analytics and device health for whoever manages leads (the same permission as the call log page). */
@Controller('call-analytics')
@TenantApi()
@RequirePermission('leads.manage')
export class CallAnalyticsController {
  constructor(private readonly service: CallAnalyticsService) {}

  @Get()
  get(@Query() q: AnalyticsQuery, @Tenant() user: TenantPrincipal) {
    return this.service.analytics(user, q);
  }

  @Get('export')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  async export(@Query() q: AnalyticsQuery, @Tenant() user: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const { csv, name } = await this.service.exportCsv(user, q);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
    return csv;
  }

  @Get('devices')
  devices(@Tenant() user: TenantPrincipal) {
    return this.service.devices(user);
  }
}

/** The rep's phone reports its own state; a rep can only write their own row. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileDeviceStatusController {
  constructor(private readonly service: CallAnalyticsService) {}

  @Post('device-status')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  report(@Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.service.report(tenantScope(user) as string, user.id, body ?? {});
  }
}

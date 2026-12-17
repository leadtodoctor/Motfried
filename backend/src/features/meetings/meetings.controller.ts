import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { MeetingsService } from './meetings.service';

/** «احجز موعدًا» on the billing page: reachable while the subscription is lapsed, like the rest of billing. */
@Controller('meeting-requests')
@TenantApi()
@Entitlement('billing')
export class MeetingsController {
  constructor(private readonly service: MeetingsService) {}

  @Get()
  @RequirePermission('billing.view')
  mine(@Tenant() user: TenantPrincipal) {
    return this.service.mine(tenantScope(user) as string);
  }

  /** { meeting_date: YYYY-MM-DD, meeting_time: HH:MM (Cairo), contact_phone?, note? } */
  @Post()
  @HttpCode(200)
  @RequirePermission('billing.manage')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(@Body() body: Record<string, unknown> | undefined, @Tenant() user: TenantPrincipal) {
    return this.service.create(tenantScope(user) as string, user.id, body ?? {});
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  cancel(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.cancel(tenantScope(user) as string, id);
  }
}

/** Every company's meeting requests, for the platform admin only. */
@Controller('platform-admin/meetings')
@TenantApi()
@Roles('platform_admin')
export class PlatformMeetingsController {
  constructor(private readonly service: MeetingsService) {}

  @Get()
  list(@Query('status') status?: string, @Query('company_id') companyId?: string) {
    return this.service.list({ status, company_id: companyId });
  }

  /** { status?: new | confirmed | done | cancelled, admin_note?: string } */
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.service.update(id, body ?? {});
  }
}

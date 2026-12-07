import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AllowFields } from '../../common/decorators/allow-fields.decorator';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { ClinicPortalService } from './clinic-portal.service';

/** The dashboard side: the link and password of a doctor's clinic page. */
@Controller('doctors/:id/portal')
@TenantApi()
@RequirePermission('doctors.manage')
export class ClinicPortalAdminController {
  constructor(private readonly service: ClinicPortalService) {}

  @Get()
  get(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.get(u, id); }

  @Put()
  async put(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) {
    const { created, portal } = await this.service.put(u, id, body);
    return { portal, created };
  }

  @Post('rotate') @HttpCode(200)
  rotate(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.rotate(u, id); }

  /** صفحات العيادات: the clinic page as the clinic sees it, for the dashboard. Reading only, so a manager with the dashboard may look. */
  @Get('bookings') @RequirePermission('dashboard.view')
  preview(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.preview(u, id, { from, to });
  }
}

/** The clinic's own page API (/clinic/:slug): a password, then a read-only list of its bookings. */
@Controller('clinic/:slug')
export class ClinicPortalPublicController {
  constructor(private readonly service: ClinicPortalService) {}

  @Post('login') @HttpCode(200) @AllowFields('token')
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  login(@Param('slug') slug: string, @Body() body: Record<string, any>) { return this.service.login(slug, body?.password); }

  @Get('bookings')
  bookings(@Param('slug') slug: string, @Headers('authorization') authorization?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.bookings(slug, authorization, { from, to });
  }
}

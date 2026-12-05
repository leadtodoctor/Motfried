import { Body, Controller, Delete, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { ClinicRevenueService } from './clinic-revenue.service';

type Body_ = Record<string, any>;

/** «حسابات العيادات»: what each unit pays, and when (clinic-revenue.service.ts). */
@Controller('clinic-revenue')
@TenantApi()
export class ClinicRevenueController {
  constructor(private readonly revenue: ClinicRevenueService) {}

  @Get() @RequirePermission('finance.view')
  overview(@Query('month') month: string, @Tenant() u: TenantPrincipal) { return this.revenue.overview(u, month); }

  @Put('collect') @RequirePermission('finance.manage')
  collect(@Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.revenue.collect(u, body); }

  @Put('terms/:doctorId') @RequirePermission('finance.manage')
  setTerms(@Param('doctorId', ParseIntPipe) id: number, @Body() body: Body_, @Tenant() u: TenantPrincipal) { return this.revenue.setTerms(u, id, body); }

  @Delete('terms/:doctorId') @RequirePermission('finance.manage')
  removeTerms(@Param('doctorId', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.revenue.removeTerms(u, id); }
}

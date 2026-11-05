import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { DoctorReportService } from './doctor-report.service';

@Controller('doctors/:id/report')
@TenantApi()
@RequirePermission('dashboard.view')
export class DoctorReportController {
  constructor(private readonly service: DoctorReportService) {}

  @Get()
  get(@Param('id', ParseIntPipe) id: number, @Query() q: Record<string, any>, @Tenant() u: TenantPrincipal) {
    return this.service.build(u, id, q);
  }
}

import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { ReportNoteDto } from './doctor-report.dto';
import { DoctorReportService } from './doctor-report.service';
import { CachedRead } from '../../common/cache/cached-read';

@Controller('doctors/:id/report')
@TenantApi()
@RequirePermission('dashboard.view')
export class DoctorReportController {
  constructor(private readonly service: DoctorReportService) {}

  @Get()
  @CachedRead(60)
  get(@Param('id', ParseIntPipe) id: number, @Query() q: Record<string, any>, @Tenant() u: TenantPrincipal) {
    return this.service.build(u, id, q);
  }

  @Get('note')
  note(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) {
    return this.service.note(u, id);
  }

  /** Whoever may open the report may write the note under it. */
  @Put('note')
  saveNote(@Param('id', ParseIntPipe) id: number, @Body() dto: ReportNoteDto, @Tenant() u: TenantPrincipal) {
    return this.service.saveNote(u, id, dto.note);
  }
}

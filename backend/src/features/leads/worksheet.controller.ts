import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { cairoDay } from '../../common/clock/cairo-clock';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { LeadListQuery } from './dto/leads.dto';
import { WorksheetService } from './worksheet.service';

/** The lead worksheet (the original's /admin/worksheet): one derived row per lead, under the leads list's filters. */
@Controller('worksheet')
@TenantApi()
export class WorksheetController {
  constructor(private readonly worksheet: WorksheetService) {}

  @Get()
  @RequirePermission('dashboard.view')
  async list(@Query() q: LeadListQuery, @Tenant() user: TenantPrincipal) {
    const { rows } = await this.worksheet.build(user, q);
    return { rows, count: rows.length };
  }

  /** Exports are the expensive requests; five a minute is more than anyone downloads by hand. */
  @Get('export')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @RequirePermission('dashboard.view')
  async export(@Query() q: LeadListQuery, @Tenant() user: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const file = await this.worksheet.export(user, q);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="worksheet-${cairoDay()}.xlsx"`,
    });
    return new StreamableFile(file);
  }
}

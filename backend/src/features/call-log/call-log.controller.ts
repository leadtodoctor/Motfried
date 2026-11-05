import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CallLogQuery, CallLogService } from './call-log.service';

@Controller('call-log')
@TenantApi()
@RequirePermission('leads.manage')
export class CallLogController {
  constructor(private readonly service: CallLogService) {}

  @Get() list(@Query() q: CallLogQuery, @Tenant() user: TenantPrincipal) { return this.service.list(user, q); }

  @Get('export') @Throttle({ default: { ttl: 60000, limit: 5 } })
  async export(@Query() q: CallLogQuery, @Tenant() user: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const { file, name } = await this.service.export(user, q);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` });
    return new StreamableFile(file);
  }
}

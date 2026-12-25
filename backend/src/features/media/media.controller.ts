import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { MediaService } from './media.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The media dashboard (the media buyer's whole view; the CRM Admin has it too). */
@Controller('media')
@TenantApi()
@RequirePermission('media.view')
export class MediaController {
  constructor(private readonly service: MediaService) {}

  @Get('doctors')
  @CachedRead(60)
  doctors(@Tenant() u: TenantPrincipal) {
    return this.service.doctors(tenantScope(u) as string);
  }

  @Get('dashboard')
  @CachedRead(60)
  dashboard(@Query() q: Record<string, string>, @Tenant() u: TenantPrincipal) {
    return this.service.dashboard(tenantScope(u) as string, q);
  }

  /** Every campaign with its results over a period (read-only, the company's own campaigns). */
  @Get('campaigns')
  @CachedRead(60)
  campaigns(@Query() q: Record<string, string>, @Tenant() u: TenantPrincipal) {
    return this.service.campaigns(tenantScope(u) as string, q);
  }

  @Get('weekly')
  @CachedRead(60)
  weekly(@Query() q: Record<string, string>, @Tenant() u: TenantPrincipal) {
    return this.service.weekly(tenantScope(u) as string, q);
  }

  @Get('export')
  async export(@Query() q: Record<string, string>, @Tenant() u: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const { file, name } = await this.service.export(tenantScope(u) as string, q);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
    });
    return new StreamableFile(file);
  }
}

import { Controller, Get, Query, UseFilters } from '@nestjs/common';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { MobileFollowupsService } from './mobile-followups.service';
import { CachedRead } from '../../../common/cache/cached-read';

/** The rep's follow-up lists and their counts, for the Android app, on the legacy paths and shapes. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileFollowupsController {
  constructor(private readonly service: MobileFollowupsService) {}

  // counts first: Nest matches in declaration order and 'my/followups/counts' must not be read as a list
  @Get('my/followups/counts')
  @CachedRead(30)
  counts(@Tenant() user: TenantPrincipal) {
    return this.service.counts(tenantScope(user) as string, user.id);
  }

  @Get('my/followups')
  @CachedRead(30)
  list(
    @Query('kind') kind: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('bookedFrom') bookedFrom: string,
    @Query('bookedTo') bookedTo: string,
    @Query('bookedOn') bookedOn: string,
    @Query('limit') limit: string,
    @Query('alarms') alarms: string,
    @Tenant() user: TenantPrincipal,
  ) {
    return this.service.list(tenantScope(user) as string, user.id, { kind, from, to, bookedFrom, bookedTo, bookedOn, limit, alarms });
  }
}

import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { FollowupQuery, OverdueFollowupQuery, TransferDto } from './dto/followups.dto';
import { FollowupsService } from './followups.service';
import { CachedRead } from '../../common/cache/cached-read';

/** The follow-ups board (the original's /admin/followups). Reading needs the dashboard; handing over needs leads.manage. */
@Controller('followups')
@TenantApi()
export class FollowupsController {
  constructor(private readonly followups: FollowupsService) {}

  @Get('counts')
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  counts(@Query('date') date: string | undefined, @Tenant() user: TenantPrincipal) {
    return this.followups.counts(user, date);
  }

  /** المتابعات المتأخرة, filtered, searched and paged on the server. */
  @Get('overdue')
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  overdue(@Query() q: OverdueFollowupQuery, @Tenant() user: TenantPrincipal) {
    return this.followups.overdue(user, q);
  }

  @Get()
  @CachedRead(30)
  @RequirePermission('dashboard.view')
  list(@Query() q: FollowupQuery, @Tenant() user: TenantPrincipal) {
    return this.followups.list(user, q);
  }

  @Post('transfer')
  @HttpCode(200)
  @RequirePermission('leads.manage')
  transfer(@Body() dto: TransferDto, @Tenant() user: TenantPrincipal) {
    return this.followups.transfer(user, dto);
  }
}

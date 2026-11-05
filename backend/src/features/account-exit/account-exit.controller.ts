import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { AccountExitService } from './account-exit.service';

/** Stopping a rep without losing what they were working on (the dashboard shows the preview first, then asks who takes it). */
@Controller('users/:id')
@TenantApi()
@RequirePermission('accounts.admin')
export class AccountExitController {
  constructor(private readonly service: AccountExitService) {}

  @Get('deactivation-preview')
  preview(@Param('id') id: string, @Tenant() u: TenantPrincipal) { return this.service.preview(u, id); }

  @Post('deactivate') @HttpCode(200)
  deactivate(@Param('id') id: string, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.service.deactivate(u, id, body); }
}

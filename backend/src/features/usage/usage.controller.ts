import { Controller, Get } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { UsageService } from './usage.service';

@Controller('company-usage')
@TenantApi()
@RequirePermission('accounts.manage')
export class UsageController {
  constructor(private readonly service: UsageService) {}

  /** The caller's company: its plan, and accounts, doctors, campaigns and sheet links used against the plan's limits. */
  @Get()
  get(@Tenant() u: TenantPrincipal) {
    return this.service.forCompany(tenantScope(u) as string);
  }
}

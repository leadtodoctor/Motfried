import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { OnboardingService } from './onboarding.service';

@Controller()
@TenantApi()
@RequirePermission('dashboard.view')
export class OnboardingController {
  constructor(private readonly service: OnboardingService) {}

  @Get('doctors/:id/onboarding')
  one(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.one(u, id); }

  @Get('onboarding')
  all(@Tenant() u: TenantPrincipal) { return this.service.all(u); }
}

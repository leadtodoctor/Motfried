import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { TourService } from './tour.service';

/**
 * The welcome tour's "already seen" flag. Every signed-in company member has one (the media buyer included, who has no
 * dashboard permission), and it works in every subscription state, so a lapsed company's owner is not shown it twice.
 */
@Controller('onboarding/tour')
@TenantApi()
@Entitlement('always')
export class TourController {
  constructor(private readonly service: TourService) {}

  @Get()
  status(@Tenant() u: TenantPrincipal) { return this.service.status(u); }

  @Post() @HttpCode(200)
  mark(@Body() body: { seen?: unknown }, @Tenant() u: TenantPrincipal) { return this.service.mark(u, body?.seen !== false); }
}

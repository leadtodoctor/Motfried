import { Controller, Get, Param, ParseIntPipe, Query, UseFilters } from '@nestjs/common';
import { MobileLeadsService } from './mobile-leads.service';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { tenantScope, TenantPrincipal } from '../../../common/tenant/tenant-scope';
import { CachedRead } from '../../../common/cache/cached-read';

/**
 * Lead reads for the Android app, on the legacy paths and shapes. Company-scoped (@TenantApi gives
 * authentication, roles and the subscription rules); a rep only ever reaches their own leads.
 */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work') // the rep's own work surface; custom roles must be granted it
@UseFilters(MobileExceptionFilter)
export class MobileLeadsController {
  constructor(private readonly service: MobileLeadsService) {}

  @Get('leads')
  @CachedRead(30)
  list(@Tenant() user: TenantPrincipal, @Query('order') order?: string) {
    // ?order=newest: the rep chose newest first in the app; oldest first otherwise
    return this.service.list(tenantScope(user) as string, user.id, order === 'newest');
  }

  // Declared before `leads/:id`, so "drafts" is never read as an id.
  @Get('leads/drafts')
  drafts(@Tenant() user: TenantPrincipal) {
    return this.service.drafts(tenantScope(user) as string, user.id);
  }

  // Declared before `leads/:id`, so "history" is never read as an id.
  @Get('leads/history')
  @CachedRead(30)
  history(
    @Query('q') q: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
    @Query('scope') scope: string,
    @Query('cursor') cursor: string,
    @Query('order') order: string,
    @Tenant() user: TenantPrincipal,
  ) {
    return this.service.history(tenantScope(user) as string, user.id, { q, page, pageSize, scope, cursor, order });
  }

  @Get('leads/:id')
  get(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.get(tenantScope(user) as string, user.id, id);
  }

  @Get('leads/:id/activity')
  activity(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.activity(tenantScope(user) as string, user.id, id);
  }

  @Get('my/doctors')
  @CachedRead(30)
  doctors(@Tenant() user: TenantPrincipal) {
    return this.service.doctors(tenantScope(user) as string, user.id);
  }

  /** Every campaign and doctor of the company a lead may be added under by hand, the rep's own campaigns first. */
  @Get('my/add-targets')
  @CachedRead(30)
  addTargets(@Tenant() user: TenantPrincipal) {
    return this.service.addTargets(tenantScope(user) as string, user.id);
  }

  /** The campaigns this employee works on, for an app before add-targets. */
  @Get('my/campaigns')
  @CachedRead(30)
  campaigns(@Tenant() user: TenantPrincipal) {
    return this.service.campaigns(tenantScope(user) as string, user.id);
  }

  @Get('services')
  services(@Tenant() user: TenantPrincipal) {
    return this.service.servicesList(tenantScope(user) as string);
  }
}

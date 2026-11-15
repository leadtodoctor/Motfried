import { Controller, Delete, Param, ParseUUIDPipe } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { PlatformAdminService } from './platform-admin.service';

/** Permanent removal of companies and users: the platform administrator only. */
@Controller('platform-admin')
@TenantApi()
@Roles('platform_admin')
export class PlatformAdminController {
  constructor(private readonly service: PlatformAdminService) {}

  @Delete('companies/:id')
  purgeCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.purgeCompany(id);
  }

  @Delete('users/:id')
  deleteUser(@Param('id', ParseUUIDPipe) id: string, @Tenant() actor: TenantPrincipal) {
    return this.service.deleteUser(id, actor.id);
  }
}

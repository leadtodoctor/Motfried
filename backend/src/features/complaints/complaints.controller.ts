import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Query, UploadedFile, UseFilters, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { ComplaintsService, IMAGE_MAX_BYTES } from './complaints.service';

/**
 * «الشكاوى والاقتراحات» from the app: any employee of a company sends one (text, and a picture if they like) and
 * sees where theirs stand. Open in every subscription state: a problem is worth hearing about even then.
 */
@Controller('mobile')
@TenantApi()
@UseFilters(MobileExceptionFilter)
export class MobileComplaintsController {
  constructor(private readonly service: ComplaintsService) {}

  /** multipart/form-data: kind (app | general | suggestion), body, and an optional file named `image`. */
  @Post('complaints')
  @HttpCode(200)
  @Entitlement('always')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: IMAGE_MAX_BYTES, files: 1, fields: 5 } }))
  create(
    @UploadedFile() image: { buffer: Buffer } | undefined,
    @Body() body: Record<string, unknown>,
    @Tenant() user: TenantPrincipal,
    @Headers('x-app-version') appVersion?: string,
  ) {
    return this.service.create(tenantScope(user) as string, user.id, body ?? {}, image, appVersion);
  }

  @Get('complaints')
  @Entitlement('always')
  mine(@Tenant() user: TenantPrincipal) {
    return this.service.mine(tenantScope(user) as string, user.id);
  }
}

/** Every company's complaints, for the platform admin only. */
@Controller('platform-admin/complaints')
@TenantApi()
@Roles('platform_admin')
export class PlatformComplaintsController {
  constructor(private readonly service: ComplaintsService) {}

  @Get()
  list(@Query('status') status?: string, @Query('company_id') companyId?: string, @Query('kind') kind?: string) {
    return this.service.list({ status, company_id: companyId, kind });
  }

  /** { status?: new | reviewing | done, admin_note?: string } */
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.service.update(id, body ?? {});
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}

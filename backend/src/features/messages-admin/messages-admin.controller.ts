import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { MessagesAdminService } from './messages-admin.service';

/** The dashboard side of what reps send: the system templates and each doctor's ready-made messages. */
@Controller()
@TenantApi()
export class MessagesAdminController {
  constructor(private readonly service: MessagesAdminService) {}

  @Get('templates') @RequirePermission('dashboard.view')
  templates(@Tenant() u: TenantPrincipal) { return this.service.templates(u); }

  @Put('templates/:key') @RequirePermission('templates.manage')
  setTemplate(@Param('key') key: string, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.service.setTemplate(u, key, body?.body); }

  @Delete('templates/:key') @RequirePermission('templates.manage')
  resetTemplate(@Param('key') key: string, @Tenant() u: TenantPrincipal) { return this.service.resetTemplate(u, key); }

  @Get('doctors/:id/messages') @RequirePermission('dashboard.view')
  list(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.list(u, id); }

  @Post('doctors/:id/messages') @RequirePermission('doctors.manage')
  create(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.service.create(u, id, body); }

  @Post('doctors/:id/messages/copy') @HttpCode(200) @RequirePermission('doctors.manage')
  copy(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.service.copy(u, id, body?.fromDoctorId); }

  @Patch('doctor-messages/:id') @RequirePermission('doctors.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, any>, @Tenant() u: TenantPrincipal) { return this.service.update(u, id, body); }

  @Delete('doctor-messages/:id') @RequirePermission('doctors.manage')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.remove(u, id); }
}

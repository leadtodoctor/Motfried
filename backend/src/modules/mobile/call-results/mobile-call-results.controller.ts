import { Body, Controller, Delete, Param, ParseIntPipe, Post, UseFilters } from '@nestjs/common';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { TenantPrincipal, tenantScope } from '../../../common/tenant/tenant-scope';
import { CallResultDto, CreateReminderDto } from './dto/mobile-call-result.dto';
import { MobileCallResultsService } from './mobile-call-results.service';

/** Call outcomes and follow-up promises for the Android app, on the legacy paths and shapes. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileCallResultsController {
  constructor(private readonly service: MobileCallResultsService) {}

  @Post('call-results')
  record(@Body() dto: CallResultDto, @Tenant() user: TenantPrincipal) {
    return this.service.record(tenantScope(user) as string, user.id, dto);
  }

  @Post('reminders')
  createReminder(@Body() dto: CreateReminderDto, @Tenant() user: TenantPrincipal) {
    return this.service.createReminder(tenantScope(user) as string, user.id, dto);
  }

  @Post('leads/:id/close')
  close(@Param('id', ParseIntPipe) id: number, @Body() body: { reason?: unknown; notes?: unknown }, @Tenant() user: TenantPrincipal) {
    return this.service.close(tenantScope(user) as string, user.id, id, body ?? {});
  }

  @Delete('reminders/:id')
  deleteReminder(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.deleteReminder(tenantScope(user) as string, user.id, id);
  }
}

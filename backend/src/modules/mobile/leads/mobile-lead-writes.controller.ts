import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, UseFilters } from '@nestjs/common';
import { MobileLeadWritesService } from './mobile-lead-writes.service';
import { ChangeDoctorDto, CreateMobileLeadDto, StartCallDto, TransferLeadDto, UpdateMobileLeadDto, WrittenContactDto } from './dto/mobile-lead-write.dto';
import { TenantApi } from '../../../common/decorators/tenant-api.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Tenant } from '../../../common/decorators/current-user.decorator';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';
import { tenantScope, TenantPrincipal } from '../../../common/tenant/tenant-scope';

/**
 * Lead writes and messages for the Android app, on the legacy paths and shapes. Company-scoped through
 * @TenantApi (auth, roles, subscription rules); the whitelist on every body means a client can never
 * set a status, owner, company or source.
 */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work') // the rep's own work surface; custom roles must be granted it
@UseFilters(MobileExceptionFilter)
export class MobileLeadWritesController {
  constructor(private readonly service: MobileLeadWritesService) {}

  @Post('leads')
  create(@Body() dto: CreateMobileLeadDto, @Tenant() user: TenantPrincipal) {
    return this.service.create(tenantScope(user) as string, user.id, dto);
  }

  @Patch('leads/:id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateMobileLeadDto, @Tenant() user: TenantPrincipal) {
    return this.service.update(tenantScope(user) as string, user.id, id, dto);
  }

  @Delete('leads/:id')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.remove(tenantScope(user) as string, user.id, id);
  }

  @Post('leads/:id/reopen')
  @HttpCode(200)
  reopen(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.reopen(tenantScope(user) as string, user.id, id);
  }

  @Post('leads/:id/written-contact')
  @HttpCode(200)
  writtenContact(@Param('id', ParseIntPipe) id: number, @Body() dto: WrittenContactDto, @Tenant() user: TenantPrincipal) {
    return this.service.writtenContact(tenantScope(user) as string, user.id, id, dto);
  }

  /**
   * The rep tapped «اتصل»: the attempt counts now, for everybody (the change goes out live), and a call past the day's
   * allowance or the whole chase is refused with the reason (409) so nobody rings over the limit.
   */
  @Post('leads/:id/dial')
  @HttpCode(200)
  startCall(@Param('id', ParseIntPipe) id: number, @Body() dto: StartCallDto, @Tenant() user: TenantPrincipal) {
    return this.service.startCall(tenantScope(user) as string, user.id, id, dto);
  }

  /** «إرجاع للنظام», retired 2026-12-12: always refused (the system returns leads at closing time); kept for older apps. */
  @Post('leads/:id/return-to-pool')
  @HttpCode(200)
  returnToPool(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.returnToPool(tenantScope(user) as string, user.id, id);
  }

  /** «نقل» (app 1.0.163+): the call center colleagues of the company the rep may hand this lead to. */
  @Get('leads/:id/transfer-targets')
  transferTargets(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.transferTargets(tenantScope(user) as string, user.id, id);
  }

  /** «نقل»: the rep hands one of their own leads to a colleague, with its booking's reminder call and its promised calls. */
  @Post('leads/:id/transfer')
  @HttpCode(200)
  transfer(@Param('id', ParseIntPipe) id: number, @Body() dto: TransferLeadDto, @Tenant() user: TenantPrincipal) {
    return this.service.transfer(tenantScope(user) as string, user.id, id, dto);
  }

  /** «تغيير الطبيب» (app 1.0.165+): the company's other active doctors, and what moving the client will do. */
  @Get('leads/:id/doctor-targets')
  doctorTargets(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.doctorTargets(tenantScope(user) as string, user.id, id);
  }

  /** «تغيير الطبيب»: the client goes to another doctor; the answer's lead is the one to go on with. */
  @Post('leads/:id/doctor')
  @HttpCode(200)
  changeDoctor(@Param('id', ParseIntPipe) id: number, @Body() dto: ChangeDoctorDto, @Tenant() user: TenantPrincipal) {
    return this.service.changeDoctor(tenantScope(user) as string, user.id, id, dto);
  }

  @Post('leads/:id/whatsapp-sent')
  @HttpCode(200)
  whatsappSent(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.whatsappSent(tenantScope(user) as string, user.id, id);
  }

  @Get('leads/:id/doctor-messages')
  doctorMessages(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.doctorMessagesFor(tenantScope(user) as string, user.id, id);
  }

  @Get('leads/:id/message/:key')
  message(@Param('id', ParseIntPipe) id: number, @Param('key') key: string, @Tenant() user: TenantPrincipal) {
    return this.service.messageFor(tenantScope(user) as string, user.id, id, key);
  }
}

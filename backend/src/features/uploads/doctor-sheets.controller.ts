import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CreateSheetDto, SheetHeadersDto, UpdateSheetDto } from './dto/sheets.dto';
import { DoctorSheetsService } from './doctor-sheets.service';

/** Automatic Google Sheets of a doctor: pick columns, add, pause, check now. */
@Controller()
@TenantApi()
@RequirePermission('uploads.manage')
export class DoctorSheetsController {
  constructor(private readonly service: DoctorSheetsService) {}

  @Post('sheet-headers')
  @HttpCode(200)
  headers(@Body() dto: SheetHeadersDto, @Tenant() user: TenantPrincipal) {
    return this.service.headers(user, dto.sheetUrl);
  }

  @Get('doctors/:doctorId/sheets')
  list(@Param('doctorId', ParseIntPipe) doctorId: number, @Tenant() user: TenantPrincipal) {
    return this.service.list(user, doctorId);
  }

  @Post('doctors/:doctorId/sheets')
  create(@Param('doctorId', ParseIntPipe) doctorId: number, @Body() dto: CreateSheetDto, @Tenant() user: TenantPrincipal) {
    return this.service.create(user, doctorId, dto);
  }

  @Get('campaigns/:campaignId/sheets')
  listForCampaign(@Param('campaignId', ParseIntPipe) campaignId: number, @Tenant() user: TenantPrincipal) {
    return this.service.listForCampaign(user, campaignId);
  }

  @Post('campaigns/:campaignId/sheets')
  createForCampaign(@Param('campaignId', ParseIntPipe) campaignId: number, @Body() dto: CreateSheetDto, @Tenant() user: TenantPrincipal) {
    return this.service.createForCampaign(user, campaignId, dto);
  }

  @Patch('sheets/:id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSheetDto, @Tenant() user: TenantPrincipal) {
    return this.service.update(user, id, dto);
  }

  @Delete('sheets/:id')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.remove(user, id);
  }

  @Post('sheets/:id/move') @HttpCode(200)
  move(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.service.move(user, id, body?.campaignId);
  }

  @Post('sheets/:id/poll')
  @HttpCode(200)
  poll(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.pollNow(user, id);
  }
}

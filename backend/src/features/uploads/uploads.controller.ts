import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { ColumnsDto, ConfirmDto } from './dto/uploads.dto';
import { UploadsService } from './uploads.service';

/** Importing leads into a campaign from an Excel/CSV file or a Google Sheet link, in three steps. */
@Controller('campaigns/:campaignId')
@TenantApi()
@RequirePermission('uploads.manage')
export class UploadsController {
  constructor(private readonly service: UploadsService) {}

  @Post('upload')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  start(
    @Param('campaignId', ParseIntPipe) campaignId: number,
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
    @Body() body: { sheetUrl?: string } | undefined,
    @Tenant() user: TenantPrincipal,
  ) {
    return this.service.start(user, campaignId, file, typeof body?.sheetUrl === 'string' ? body.sheetUrl : undefined);
  }

  @Post('upload/:rawToken/columns')
  @HttpCode(200)
  columns(@Param('campaignId', ParseIntPipe) campaignId: number, @Param('rawToken') rawToken: string, @Body() dto: ColumnsDto, @Tenant() user: TenantPrincipal) {
    return this.service.columns(user, campaignId, rawToken, dto);
  }

  @Post('upload/:token/confirm')
  @HttpCode(200)
  confirm(@Param('campaignId', ParseIntPipe) campaignId: number, @Param('token') token: string, @Body() dto: ConfirmDto, @Tenant() user: TenantPrincipal) {
    return this.service.confirm(user, campaignId, token, dto?.force === true);
  }

  @Delete('upload/:token')
  cancel(@Param('campaignId', ParseIntPipe) campaignId: number, @Param('token') token: string, @Tenant() user: TenantPrincipal) {
    return this.service.cancel(user, campaignId, token);
  }

  @Get('uploads')
  list(@Param('campaignId', ParseIntPipe) campaignId: number, @Tenant() user: TenantPrincipal) {
    return this.service.list(user, campaignId);
  }

  @Delete('uploads/:uploadId')
  undo(@Param('campaignId', ParseIntPipe) campaignId: number, @Param('uploadId', ParseIntPipe) uploadId: number, @Tenant() user: TenantPrincipal) {
    return this.service.undo(user, campaignId, uploadId);
  }
}

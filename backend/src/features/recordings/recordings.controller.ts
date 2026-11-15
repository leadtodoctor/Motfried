import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res, UploadedFile, UseFilters, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission, RequirePermissionOrPlatform } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { isPlatformAdmin, listScope, tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { MAX_RECORDING_BYTES, parseMeta, RecordingsService } from './recordings.service';

/** The app uploads a call's audio right after the call ends. A rep can send, never read back. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileRecordingsController {
  constructor(private readonly service: RecordingsService) {}

  @Post('recordings')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_RECORDING_BYTES, files: 1 } }))
  upload(@UploadedFile() file: { buffer: Buffer; size: number } | undefined, @Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.service.store(tenantScope(user) as string, user.id, file, parseMeta(body ?? {}));
  }
}

const num = (v: string | undefined) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** Listening to and deleting recordings: roles holding recordings.manage (admin and owner by default), nobody else. */
@Controller('recordings')
@TenantApi()
@RequirePermissionOrPlatform('recordings.manage')
export class RecordingsController {
  constructor(private readonly service: RecordingsService) {}

  private company(user: TenantPrincipal, requested?: string): string {
    const id = listScope(user, requested);
    if (!id) throw new BadRequestException('company_id مطلوب');
    return id;
  }

  @Get()
  list(
    @Tenant() user: TenantPrincipal,
    @Query('company_id') companyId?: string,
    @Query('user_id') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('phone') phone?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.list(this.company(user, companyId), { userId, from: num(from), to: num(to), phone, limit: num(limit), offset: num(offset) });
  }

  /** The audio itself, with Range support so the player can seek. Never cached, never sniffed. */
  @Get(':id/audio')
  audio(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal, @Res() res: Response) {
    return this.service.fileFor(id, tenantScope(user)).then(
      ({ path, mime }) =>
        new Promise<void>((resolve, reject) =>
          res.sendFile(path, { headers: { 'Content-Type': mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' } }, (err) => (err ? reject(err) : resolve())),
        ),
    );
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.remove(id, tenantScope(user));
  }
}

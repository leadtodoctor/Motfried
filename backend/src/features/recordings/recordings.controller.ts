import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query, UseFilters } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission, RequirePermissionOrPlatform } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { listScope, tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { RecordingsService } from './recordings.service';

/** The app uploads a call's audio right after the call ends, straight to the bucket. A rep can send, never read back. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileRecordingsController {
  constructor(private readonly service: RecordingsService) {}

  /** Step 1: ask for a signed upload link for one call's file. */
  @Post('recordings/presign')
  @HttpCode(200)
  presign(@Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.service.prepare(tenantScope(user) as string, user.id, body ?? {});
  }

  /** The rep accepted the call-recording notice in the app; the first acceptance time is kept. */
  @Post('recordings/consent')
  @HttpCode(200)
  consent(@Tenant() user: TenantPrincipal) {
    return this.service.recordConsent(user.id);
  }

  /** Step 2: tell the server the file is in the bucket; it checks it and records the call's details. */
  @Post('recordings/confirm')
  @HttpCode(200)
  confirm(@Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.service.confirm(tenantScope(user) as string, user.id, body ?? {});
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
    @Query('lead_id') leadId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.list(this.company(user, companyId), { userId, from: num(from), to: num(to), phone, leadId: num(leadId), limit: num(limit), offset: num(offset) });
  }

  /** A signed link (valid ten minutes) the player streams from the bucket directly, so the audio never loads this server. */
  @Get(':id/audio-url')
  audioUrl(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.listenLink(id, tenantScope(user));
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) {
    return this.service.remove(id, tenantScope(user));
  }
}

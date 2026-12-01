import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query, UseFilters } from '@nestjs/common';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission, RequirePermissionOrPlatform } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { listScope, tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { RecordingsService } from './recordings.service';
import { RecordingFeedbackService } from './recording-feedback.service';

/** The app uploads a call's audio right after the call ends, straight to the bucket. A rep can send, never read back. */
@Controller('mobile')
@TenantApi()
@RequirePermission('leads.work')
@UseFilters(MobileExceptionFilter)
export class MobileRecordingsController {
  constructor(private readonly service: RecordingsService, private readonly feedback: RecordingFeedbackService) {}

  /** The CRM Admin's notes on the Setter's own recorded calls («ملاحظات الإدارة»), with the call and the lead. */
  @Get('my/feedback')
  myFeedback(@Tenant() user: TenantPrincipal) {
    return this.feedback.mine(tenantScope(user) as string, user.id);
  }

  /** Marks the Setter's notes read: the ones named in `ids`, or all of them. */
  @Post('my/feedback/read')
  @HttpCode(200)
  readFeedback(@Body() body: Record<string, unknown>, @Tenant() user: TenantPrincipal) {
    return this.feedback.markRead(tenantScope(user) as string, user.id, body?.ids);
  }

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
  constructor(private readonly service: RecordingsService, private readonly feedback: RecordingFeedbackService) {}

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

  /** Answered lead calls with no recording on the server (made every few minutes), until the CRM Admin writes «تم الاطلاع». */
  @Get('alerts')
  alerts(@Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.alerts(this.company(user, companyId));
  }

  @Get('alerts/count')
  alertCount(@Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.alertCount(this.company(user, companyId));
  }

  @Post('alerts/:id/seen')
  @HttpCode(200)
  alertSeen(@Param('id', ParseIntPipe) id: number, @Body('note') note: unknown, @Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.markSeen(this.company(user, companyId), id, user, note);
  }

  /** The notes written on one alert (a call with no recording). */
  @Get('alerts/:id/feedback')
  alertFeedbackOf(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.forAlert(this.company(user, companyId), id);
  }

  /** A note on a call with no recording, delivered to its Setter like any other note («ملاحظات الإدارة»). */
  @Post('alerts/:id/feedback')
  addAlertFeedback(@Param('id', ParseIntPipe) id: number, @Body('body') body: unknown, @Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.addForAlert(this.company(user, companyId), id, user.id, body);
  }

  /** The notes written on one recording. */
  @Get(':id/feedback')
  feedbackOf(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.forRecording(this.company(user, companyId), id);
  }

  /** A note on one recording, delivered to the Setter who made the call. */
  @Post(':id/feedback')
  addFeedback(@Param('id', ParseIntPipe) id: number, @Body('body') body: unknown, @Tenant() user: TenantPrincipal, @Query('company_id') companyId?: string) {
    return this.feedback.add(this.company(user, companyId), id, user.id, body);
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

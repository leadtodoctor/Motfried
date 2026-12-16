import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { baseUrlOf } from '../app-release/app-release.service';
import { AssistantCredits, RECEIPT_MAX_BYTES } from './assistant-credits';
import { AssistantService } from './assistant.service';

/**
 * «المساعد الذكي» in the dashboard's chat window: a member's own conversation, the files they attach, and the buttons
 * that confirm or cancel what it prepared. Open to whoever may open the dashboard; what it can do for each member is
 * decided by their permissions, tool by tool.
 */
@Controller('assistant')
@TenantApi()
@RequirePermission('dashboard.view')
export class AssistantController {
  constructor(private readonly service: AssistantService, private readonly credits: AssistantCredits) {}

  @Get()
  history(@Tenant() u: TenantPrincipal) { return this.service.history(u); }

  @Get('threads/:id')
  thread(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.thread(u, id); }

  /** A file offered under one of the assistant's answers, made fresh for this member. */
  @Get('messages/:id/files/:fileId')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async download(@Param('id', ParseIntPipe) id: number, @Param('fileId') fileId: string, @Tenant() u: TenantPrincipal, @Res({ passthrough: true }) res: Response) {
    const f = await this.service.download(u, id, String(fileId).slice(0, 40));
    const ascii = f.name.replace(/[^\x20-\x7e]+/g, '_');
    res.set({ 'Content-Type': f.type, 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}` });
    return new StreamableFile(f.buffer);
  }

  @Delete('threads/:id')
  removeThread(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.remove(u, id); }

  /** Without threadId the message starts a new conversation. */
  @Post('messages') @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  send(@Body() body: { body?: string; fileId?: string; threadId?: number } | undefined, @Tenant() u: TenantPrincipal) { return this.service.send(u, body?.body, body?.fileId, body?.threadId); }

  @Post('files') @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  attach(@UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined, @Tenant() u: TenantPrincipal) { return this.service.attach(u, file); }

  @Post('actions/:id/confirm') @HttpCode(200)
  confirm(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal, @Req() req: Request) { return this.service.confirm(u, id, baseUrlOf(req)); }

  @Post('actions/:id/cancel') @HttpCode(200)
  cancel(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.cancel(u, id); }

  /** The company's balance of requests, the packs on sale and its charge requests. */
  @Get('credits')
  balance(@Tenant() u: TenantPrincipal) { return this.credits.summary(u.company_id!); }

  /**
   * A claim that the company paid by InstaPay, as multipart/form-data: pack_id, or requests and amount; reference
   * and/or a picture named `receipt`; payer_phone? and note?.
   */
  @Post('credits/requests') @HttpCode(200)
  @RequirePermission('billing.manage')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: RECEIPT_MAX_BYTES, files: 1, fields: 10 } }))
  requestCharge(@UploadedFile() receipt: { buffer: Buffer } | undefined, @Body() body: Record<string, unknown> | undefined, @Tenant() u: TenantPrincipal) {
    return this.credits.requestCharge(u.company_id!, u.id, body ?? {}, receipt);
  }

  @Delete()
  clear(@Tenant() u: TenantPrincipal) { return this.service.remove(u); }
}

/** The assistant's packs, every company's balance and the charge requests to review: the platform admin only. */
@Controller('platform-admin/assistant-credits')
@TenantApi()
@Roles('platform_admin')
export class PlatformAssistantCreditsController {
  constructor(private readonly credits: AssistantCredits) {}

  @Get()
  overview() { return this.credits.adminOverview(); }

  /** { name, requests, price, currency? } */
  @Post('packs') @HttpCode(200)
  createPack(@Body() body: Record<string, unknown> | undefined) { return this.credits.savePack(body ?? {}); }

  /** { name?, requests?, price?, currency?, active? } */
  @Patch('packs/:id')
  updatePack(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown> | undefined) { return this.credits.savePack(body ?? {}, id); }

  @Post('requests/:id/approve') @HttpCode(200)
  approve(@Param('id', ParseIntPipe) id: number, @Body() body: { note?: string; requests?: number } | undefined, @Tenant() u: TenantPrincipal) { return this.credits.approve(id, u.id, body?.note, body?.requests); }

  @Post('requests/:id/reject') @HttpCode(200)
  reject(@Param('id', ParseIntPipe) id: number, @Body() body: { note?: string } | undefined, @Tenant() u: TenantPrincipal) { return this.credits.reject(id, u.id, body?.note); }

  /** { company_id, requests (negative takes back), note? } */
  @Post('grant') @HttpCode(200)
  grant(@Body() body: Record<string, unknown> | undefined, @Tenant() u: TenantPrincipal) { return this.credits.grant(body?.company_id, body?.requests, u.id, body?.note); }
}

import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { baseUrlOf } from '../app-release/app-release.service';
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
  constructor(private readonly service: AssistantService) {}

  @Get()
  history(@Tenant() u: TenantPrincipal) { return this.service.history(u); }

  @Get('threads/:id')
  thread(@Param('id', ParseIntPipe) id: number, @Tenant() u: TenantPrincipal) { return this.service.thread(u, id); }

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

  @Delete()
  clear(@Tenant() u: TenantPrincipal) { return this.service.remove(u); }
}

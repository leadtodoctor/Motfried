import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, UseGuards, UseFilters } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { MobileExceptionFilter } from '../../common/filters/mobile-exception.filter';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CHAT_TOKEN_PURPOSE } from './chat.gateway';
import { ChatService } from './chat.service';
import { publicOrigin } from '../app-release/app-release.service';

/**
 * The chat over HTTP: lists, history, sending. Signed-in only; who may see which thread is decided per thread in the
 * service (a platform admin, a CRM Admin, a member), so a lapsed subscription does not cut a company off from support.
 */
@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chat: ChatService, private readonly jwt: JwtService) {}

  /** A ten-minute token for the live connection, and where to connect (the API's public address). */
  @Get('socket')
  async socket(@Tenant() user: TenantPrincipal) {
    const token = await this.jwt.signAsync({ sub: user.id, cid: user.company_id, purpose: CHAT_TOKEN_PURPOSE }, { expiresIn: '10m' });
    return { url: publicOrigin(process.env.API_BASE_URL) || null, path: '/socket.io', namespace: '/chat', token };
  }

  @Get('threads')
  threads(@Tenant() user: TenantPrincipal) { return this.chat.threads(user); }

  @Get('members')
  members(@Tenant() user: TenantPrincipal) { return this.chat.members(user); }

  @Post('with/:userId') @HttpCode(200)
  withMember(@Param('userId', ParseUUIDPipe) userId: string, @Tenant() user: TenantPrincipal) { return this.chat.withMember(user, userId); }

  @Get('threads/:id/messages')
  messages(@Param('id', ParseIntPipe) id: number, @Query('after') after: string | undefined, @Tenant() user: TenantPrincipal) {
    return this.chat.messages(user, id, after ? Number(after) || undefined : undefined);
  }

  @Post('threads/:id/messages')
  send(@Param('id', ParseIntPipe) id: number, @Body('body') body: string, @Tenant() user: TenantPrincipal) { return this.chat.send(user, id, body); }

  @Post('threads/:id/read') @HttpCode(200)
  read(@Param('id', ParseIntPipe) id: number, @Tenant() user: TenantPrincipal) { return this.chat.read(user, id); }
}

/** The app's chat screen: the Setter's one thread with the CRM Admins (polled; the app sends over HTTP). */
@Controller('mobile/chat')
@UseGuards(JwtAuthGuard)
@UseFilters(MobileExceptionFilter)
export class MobileChatController {
  constructor(private readonly chat: ChatService, private readonly jwt: JwtService) {}

  /** The app's live connection (lead changes as they happen): the same ten-minute token and address the web app gets. */
  @Get('socket')
  async socket(@Tenant() user: TenantPrincipal) {
    const token = await this.jwt.signAsync({ sub: user.id, cid: user.company_id, purpose: CHAT_TOKEN_PURPOSE }, { expiresIn: '10m' });
    // me: the app skips the live notes of its own writes (their `by`), which it has already shown
    return { url: publicOrigin(process.env.API_BASE_URL) || null, path: '/socket.io', namespace: '/chat', token, me: user.id };
  }

  /** Unread count and last message, without marking anything read: the phone's background check for a new message. */
  @Get('unread')
  async unread(@Tenant() user: TenantPrincipal) {
    const t = await this.chat.mine(user);
    return this.chat.unreadOf(user, t.id);
  }

  @Get()
  async mine(@Query('after') after: string | undefined, @Tenant() user: TenantPrincipal) {
    const t = await this.chat.mine(user);
    return this.chat.messages(user, t.id, after ? Number(after) || undefined : undefined);
  }

  @Post()
  async send(@Body('body') body: string, @Tenant() user: TenantPrincipal) {
    const t = await this.chat.mine(user);
    return this.chat.send(user, t.id, body);
  }
}

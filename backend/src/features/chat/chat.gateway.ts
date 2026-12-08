import { Logger, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { PLATFORM_ADMIN } from '../../common/tenant/tenant-scope';
import { ChatService } from './chat.service';
import { companyRoom, LiveService } from '../live/live.service';

export const CHAT_TOKEN_PURPOSE = 'chat';

/**
 * The live side of the chat (socket.io, namespace /chat). A browser gets a short-lived chat token from GET /api/chat/socket
 * (its session cookie stays on the web app's domain), connects with it, and is put in its rooms: its own user room, the
 * company's CRM Admins room, the platform room. Messages are still sent over HTTP; this only announces them. Auth is the
 * token, never a cookie, so any origin may connect.
 *
 * Every company member also joins the company's room, where lead changes are announced (LiveService). The call-center app
 * connects here too, with a token from GET /api/mobile/chat/socket.
 */
@WebSocketGateway({ namespace: '/chat', cors: { origin: true } })
export class ChatGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger('ChatGateway');

  constructor(
    private readonly chat: ChatService,
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly live: LiveService,
  ) {}

  onModuleInit() {
    this.chat.notify = (rooms, event, payload) => {
      if (!this.server) return;
      let to = this.server.to(rooms[0]);
      for (const r of rooms.slice(1)) to = to.to(r);
      to.emit(event, payload);
    };
    this.live.emit = (room, event, payload) => this.server?.to(room).emit(event, payload);
  }

  async handleConnection(socket: Socket) {
    try {
      const token = String((socket.handshake.auth as any)?.token ?? '');
      const payload: any = await this.jwt.verifyAsync(token);
      if (payload?.purpose !== CHAT_TOKEN_PURPOSE || !payload.sub) throw new Error('not a chat token');
      const [u] = await this.ds.query("SELECT id, platform_role, status FROM users WHERE id = ? AND status IN ('active', 'pending')", [payload.sub]);
      if (!u) throw new Error('no such user');
      let companyId: string | null = null;
      let role: string | null = null;
      if (u.platform_role !== PLATFORM_ADMIN && payload.cid) {
        const [m] = await this.ds.query("SELECT role FROM company_memberships WHERE company_id = ? AND user_id = ? AND status = 'active'", [payload.cid, u.id]);
        if (m) { companyId = payload.cid; role = m.role; }
      }
      for (const room of this.chat.roomsFor({ id: u.id, company_id: companyId, role, platform_role: u.platform_role })) await socket.join(room);
      if (companyId) await socket.join(companyRoom(companyId));
    } catch (e: any) {
      this.logger.debug(`refused a chat socket: ${e?.message ?? e}`);
      socket.disconnect(true);
    }
  }
}

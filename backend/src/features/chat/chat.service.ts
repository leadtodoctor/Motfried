import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PLATFORM_ADMIN, TenantPrincipal } from '../../common/tenant/tenant-scope';

export type ThreadKind = 'support' | 'internal';
/** The asker opens the conversation (a company in support, a member internally); the answerer replies (the platform, the CRM Admins). */
export type Side = 'asker' | 'answerer';

export interface ThreadRow {
  id: number;
  company_id: string;
  kind: ThreadKind;
  member_key: string;
  last_message_at: Date | null;
  last_preview: string | null;
  asker_read_at: Date | null;
  answerer_read_at: Date | null;
}

export interface ChatMessage { id: number; threadId: number; side: Side; senderId: string; senderName: string; body: string; at: string }

const OWNER = 'owner';
const MAX_BODY = 2000;
const PAGE = 200;

/** Where a new message is announced: the rooms the gateway joins sockets to. */
export function roomsOf(thread: Pick<ThreadRow, 'kind' | 'company_id' | 'member_key'>): string[] {
  return thread.kind === 'support' ? ['platform', `owners:${thread.company_id}`] : [`owners:${thread.company_id}`, `user:${thread.member_key}`];
}

const isPlatform = (u: TenantPrincipal) => u.platform_role === PLATFORM_ADMIN;
const isOwner = (u: TenantPrincipal) => !!u.company_id && u.role === OWNER;

/**
 * Two kinds of conversation. Support: a company's CRM Admins (the owner role) with the platform administrator, one thread
 * per company, open whenever they want, answered when the platform gets to it. Internal: any other member of a company
 * (Setter, Media Buyer, a custom role) with that company's CRM Admins, one thread per member. Sending goes through here;
 * the gateway only carries the news to whoever is connected.
 */
@Injectable()
export class ChatService {
  /** Set by the gateway: pushes an event to rooms (no-op until it starts). */
  notify: (rooms: string[], event: string, payload: unknown) => void = () => undefined;

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async thread(id: number): Promise<ThreadRow> {
    const [t] = await this.ds.query('SELECT * FROM chat_threads WHERE id = ?', [id]);
    if (!t) throw new NotFoundException('المحادثة غير موجودة');
    return { ...t, id: Number(t.id) };
  }

  /** Which side `user` speaks for in `t`, or a refusal when the thread is not theirs. */
  sideOf(user: TenantPrincipal, t: ThreadRow): Side {
    if (isPlatform(user) && t.kind === 'support') return 'answerer';
    if (user.company_id === t.company_id) {
      if (isOwner(user)) return t.kind === 'support' ? 'asker' : 'answerer';
      if (t.kind === 'internal' && t.member_key === user.id) return 'asker';
    }
    throw new ForbiddenException('هذه المحادثة ليست لك');
  }

  private async getOrCreate(companyId: string, kind: ThreadKind, memberKey: string): Promise<ThreadRow> {
    await this.ds.query('INSERT IGNORE INTO chat_threads (company_id, kind, member_key) VALUES (?, ?, ?)', [companyId, kind, memberKey]);
    const [t] = await this.ds.query('SELECT * FROM chat_threads WHERE company_id = ? AND kind = ? AND member_key = ?', [companyId, kind, memberKey]);
    return { ...t, id: Number(t.id) };
  }

  private async unread(t: ThreadRow, side: Side): Promise<number> {
    const readAt = side === 'asker' ? t.asker_read_at : t.answerer_read_at;
    const other: Side = side === 'asker' ? 'answerer' : 'asker';
    const [r] = await this.ds.query(
      `SELECT COUNT(*) AS n FROM chat_messages WHERE thread_id = ? AND side = ?${readAt ? ' AND created_at > ?' : ''}`,
      readAt ? [t.id, other, readAt] : [t.id, other],
    );
    return Number(r?.n ?? 0);
  }

  /** The thread as a list shows it, from `side`'s point of view. */
  private async summary(t: ThreadRow, side: Side) {
    let title = '';
    let subtitle = '';
    if (t.kind === 'support') {
      const [c] = await this.ds.query('SELECT name FROM companies WHERE id = ?', [t.company_id]);
      title = side === 'answerer' ? c?.name ?? 'شركة' : 'الدعم الفني';
      subtitle = side === 'answerer' ? 'CRM Admin' : 'بيرد عليك فريق الموقع';
    } else {
      const [m] = await this.ds.query(
        'SELECT u.name, cm.role FROM users u LEFT JOIN company_memberships cm ON cm.user_id = u.id AND cm.company_id = ? WHERE u.id = ?',
        [t.company_id, t.member_key],
      );
      title = side === 'answerer' ? m?.name ?? 'عضو' : 'CRM Admin';
      subtitle = side === 'answerer' ? ROLE_NAMES[m?.role] ?? m?.role ?? '' : 'مدير الشركة';
    }
    return {
      id: t.id, kind: t.kind, companyId: t.company_id, memberId: t.member_key || null, title, subtitle, side,
      lastMessageAt: t.last_message_at ? new Date(t.last_message_at).toISOString() : null, lastPreview: t.last_preview, unread: await this.unread(t, side),
    };
  }

  /**
   * The conversations `user` has. The platform: every company's support thread that has a message. A CRM Admin: the
   * company's support thread (created on first look) and every member's thread. Anyone else: their own thread.
   */
  async threads(user: TenantPrincipal) {
    let rows: ThreadRow[];
    if (isPlatform(user)) {
      rows = await this.ds.query("SELECT * FROM chat_threads WHERE kind = 'support' AND last_message_at IS NOT NULL ORDER BY last_message_at DESC LIMIT 300");
    } else if (isOwner(user)) {
      await this.getOrCreate(user.company_id!, 'support', '');
      rows = await this.ds.query(
        "SELECT * FROM chat_threads WHERE company_id = ? AND (kind = 'support' OR last_message_at IS NOT NULL) ORDER BY kind = 'support' DESC, last_message_at DESC",
        [user.company_id],
      );
    } else if (user.company_id) {
      rows = [await this.getOrCreate(user.company_id, 'internal', user.id)];
    } else {
      return { threads: [], unread: 0 };
    }
    const threads = [];
    for (const r of rows) {
      const t = { ...r, id: Number(r.id) };
      threads.push(await this.summary(t, this.sideOf(user, t)));
    }
    return { threads, unread: threads.reduce((s, t) => s + t.unread, 0) };
  }

  /** The company's members a CRM Admin can start a conversation with (everyone but the CRM Admins). */
  async members(user: TenantPrincipal) {
    if (!isOwner(user)) throw new ForbiddenException('هذه الصفحة لمسؤول الشركة فقط');
    const rows = await this.ds.query(
      `SELECT u.id, u.name, cm.role FROM company_memberships cm JOIN users u ON u.id = cm.user_id
        WHERE cm.company_id = ? AND cm.role <> ? AND cm.status = 'active' AND u.status IN ('active', 'pending') ORDER BY u.name`,
      [user.company_id, OWNER],
    );
    return rows.map((r: any) => ({ id: r.id, name: r.name, role: r.role, roleName: ROLE_NAMES[r.role] ?? r.role }));
  }

  /** A CRM Admin opens (or reopens) the thread with one member. */
  async withMember(user: TenantPrincipal, memberId: string) {
    if (!isOwner(user)) throw new ForbiddenException('هذه الصفحة لمسؤول الشركة فقط');
    const [m] = await this.ds.query("SELECT role FROM company_memberships WHERE company_id = ? AND user_id = ? AND status = 'active'", [user.company_id, memberId]);
    if (!m || m.role === OWNER) throw new NotFoundException('الموظف غير موجود');
    const t = await this.getOrCreate(user.company_id!, 'internal', memberId);
    return this.summary(t, 'answerer');
  }

  /** The member's own thread with the CRM Admins (the app's chat screen). */
  async mine(user: TenantPrincipal) {
    if (!user.company_id || isOwner(user)) throw new BadRequestException('هذه المحادثة لأعضاء الشركة');
    const t = await this.getOrCreate(user.company_id, 'internal', user.id);
    return this.summary(t, 'asker');
  }

  /** The thread's messages (the latest page, or the ones after `afterId`); reading them marks them read for that side. */
  async messages(user: TenantPrincipal, threadId: number, afterId?: number) {
    const t = await this.thread(threadId);
    const side = this.sideOf(user, t);
    const rows = await this.ds.query(
      `SELECT * FROM (SELECT m.id, m.thread_id, m.side, m.sender_user_id, m.body, m.created_at, u.name
                        FROM chat_messages m LEFT JOIN users u ON u.id = m.sender_user_id
                       WHERE m.thread_id = ?${afterId ? ' AND m.id > ?' : ''} ORDER BY m.id DESC LIMIT ${PAGE}) x ORDER BY id`,
      afterId ? [threadId, afterId] : [threadId],
    );
    await this.markRead(t, side);
    return { thread: await this.summary(await this.thread(threadId), side), messages: rows.map(toMessage) };
  }

  /** The thread's unread count for this user and its last message, leaving it unread. */
  async unreadOf(user: TenantPrincipal, threadId: number) {
    const t = await this.thread(threadId);
    const s = await this.summary(t, this.sideOf(user, t));
    return { unread: s.unread, lastPreview: s.lastPreview ?? null, lastMessageAt: s.lastMessageAt ?? null };
  }

  private async markRead(t: ThreadRow, side: Side) {
    await this.ds.query(`UPDATE chat_threads SET ${side === 'asker' ? 'asker_read_at' : 'answerer_read_at'} = CURRENT_TIMESTAMP(3) WHERE id = ?`, [t.id]);
  }

  async read(user: TenantPrincipal, threadId: number) {
    const t = await this.thread(threadId);
    await this.markRead(t, this.sideOf(user, t));
    return { ok: true };
  }

  async send(user: TenantPrincipal, threadId: number, bodyRaw: unknown) {
    const body = String(bodyRaw ?? '').trim();
    if (!body) throw new BadRequestException('اكتب رسالة');
    if (body.length > MAX_BODY) throw new BadRequestException(`الرسالة أطول من ${MAX_BODY} حرف`);
    const t = await this.thread(threadId);
    const side = this.sideOf(user, t);
    const res: any = await this.ds.query('INSERT INTO chat_messages (thread_id, company_id, sender_user_id, side, body) VALUES (?, ?, ?, ?, ?)', [t.id, t.company_id, user.id, side, body]);
    await this.ds.query(
      `UPDATE chat_threads SET last_message_at = CURRENT_TIMESTAMP(3), last_preview = ?, ${side === 'asker' ? 'asker_read_at' : 'answerer_read_at'} = CURRENT_TIMESTAMP(3) WHERE id = ?`,
      [body.slice(0, 200), t.id],
    );
    const [row] = await this.ds.query(
      'SELECT m.id, m.thread_id, m.side, m.sender_user_id, m.body, m.created_at, u.name FROM chat_messages m LEFT JOIN users u ON u.id = m.sender_user_id WHERE m.id = ?',
      [Number(res.insertId)],
    );
    const message = toMessage(row);
    this.notify(roomsOf(t), 'chat:message', { threadId: t.id, kind: t.kind, companyId: t.company_id, message });
    return { message };
  }

  /** The rooms a connected user belongs to (the gateway joins them). */
  roomsFor(user: { id: string; company_id: string | null; role: string | null; platform_role: string | null }): string[] {
    const rooms = [`user:${user.id}`];
    if (user.platform_role === PLATFORM_ADMIN) rooms.push('platform');
    if (user.company_id && user.role === OWNER) rooms.push(`owners:${user.company_id}`);
    return rooms;
  }
}

const ROLE_NAMES: Record<string, string> = { sales: 'Call Center', media_buyer: 'Media Buyer', owner: 'CRM Admin' };

function toMessage(r: any): ChatMessage {
  return {
    id: Number(r.id), threadId: Number(r.thread_id), side: r.side, senderId: r.sender_user_id, senderName: r.name ?? '',
    body: r.body, at: new Date(r.created_at).toISOString(),
  };
}

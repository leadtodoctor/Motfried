import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { OPEN_LEAD_STATUSES } from '../distribution/distribution.service';

const FRESH = ['new', 'no_answer'];
const IN_PROGRESS = OPEN_LEAD_STATUSES.filter((s) => !FRESH.includes(s));
const marks = (xs: unknown[]) => xs.map(() => '?').join(',');

/**
 * Stopping an account without losing its work. New and unanswered leads go back to their doctor's pool; everything the rep was in
 * the middle of - interested clients, follow-ups, bookings awaiting a reminder call - goes to a named colleague of the same team,
 * and otherwise stays put, which the answer says in numbers (a departed rep's thirty interested leads must never sit unseen).
 */
@Injectable()
export class AccountExitService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async member(companyId: string, userId: string) {
    const [m] = await this.ds.query(
      `SELECT u.id, u.name, u.status AS userStatus, u.platform_role AS platformRole, cm.role, cm.team_id AS teamId, cm.status AS membershipStatus
       FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ?`, [companyId, userId]);
    if (!m) throw new NotFoundException('الحساب ده مش موجود');
    return { ...m, teamId: m.teamId == null ? null : Number(m.teamId) };
  }

  private async counts(db: DataSource | EntityManager, companyId: string, userId: string) {
    const one = async (sql: string, args: unknown[]) => Number((await db.query(sql, args))[0].c);
    return {
      returnable: await one(`SELECT COUNT(*) c FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(FRESH)})`, [companyId, userId, ...FRESH]),
      transferable: await one(`SELECT COUNT(*) c FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(IN_PROGRESS)})`, [companyId, userId, ...IN_PROGRESS]),
      closed: await one(`SELECT COUNT(*) c FROM leads WHERE company_id = ? AND owner_user_id = ? AND status NOT IN (${marks(OPEN_LEAD_STATUSES)})`, [companyId, userId, ...OPEN_LEAD_STATUSES]),
      pendingReminderCalls: await one(`SELECT COUNT(*) c FROM bookings WHERE company_id = ? AND reminder_owner_user_id = ? AND status = 'scheduled' AND reminder_call_at IS NULL`, [companyId, userId]),
      pendingFollowUps: await one('SELECT COUNT(*) c FROM reminders WHERE company_id = ? AND user_id = ? AND remind_at >= UTC_TIMESTAMP(3)', [companyId, userId]),
    };
  }

  async preview(actor: TenantPrincipal, userId: string) {
    const companyId = tenantScope(actor) as string;
    const t = await this.member(companyId, userId);
    const candidates = await this.ds.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND u.status IN ('active','pending') AND u.id <> ? AND cm.team_id <=> ? ORDER BY u.name`,
      [companyId, userId, t.teamId]);
    return { id: t.id, name: t.name, role: t.role, ...(await this.counts(this.ds, companyId, userId)), candidates };
  }

  async deactivate(actor: TenantPrincipal, userId: string, body: { transferToUserId?: unknown }) {
    const companyId = tenantScope(actor) as string;
    const t = await this.member(companyId, userId);
    if (t.platformRole) throw new NotFoundException('الحساب ده مش موجود');
    if (t.id === actor.id) throw new BadRequestException('مينفعش توقف حسابك انت');
    if (t.userStatus === 'inactive' || t.userStatus === 'suspended') throw new BadRequestException('الحساب ده متوقّف بالفعل');
    if (t.role === 'owner') {
      const [{ c }] = await this.ds.query(
        `SELECT COUNT(*) c FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.role = 'owner' AND u.status = 'active'`, [companyId]);
      if (Number(c) <= 1) throw new BadRequestException('مينفعش توقف آخر حساب مالك');
    }

    let receiver: { id: string; name: string } | null = null;
    if (body?.transferToUserId != null && body.transferToUserId !== '') {
      const r = await this.member(companyId, String(body.transferToUserId)).catch(() => null);
      if (!r || r.role !== 'sales' || r.membershipStatus !== 'active' || !['active', 'pending'].includes(r.userStatus)) throw new BadRequestException('الموظف اللي هيستلم مش موجود');
      if (r.id === t.id) throw new BadRequestException('مينفعش ينقل لنفسه');
      // leads never cross teams, so neither can a hand-over on the way out
      if (r.teamId !== t.teamId) throw new BadRequestException('الموظف اللي هيستلم لازم يكون في نفس الفريق');
      receiver = { id: r.id, name: r.name };
    }

    return this.ds.transaction(async (em) => {
      const before = await this.counts(em, companyId, userId);
      const fresh: any[] = await em.query(`SELECT id FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(FRESH)}) FOR UPDATE`, [companyId, userId, ...FRESH]);
      for (const l of fresh) {
        await em.query('UPDATE leads SET owner_user_id = NULL, claimed_at = NULL, whatsapp_sent_at = NULL WHERE company_id = ? AND id = ?', [companyId, l.id]);
        await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,0)', [companyId, l.id, userId, 'returned']);
      }
      let transferred = 0; let movedReminders = 0; let movedReminderCalls = 0;
      if (receiver) {
        const open: any[] = await em.query(`SELECT id FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(IN_PROGRESS)}) FOR UPDATE`, [companyId, userId, ...IN_PROGRESS]);
        for (const l of open) {
          // the first claim is kept before claimed_at moves
          await em.query('UPDATE leads SET first_claimed_at = COALESCE(first_claimed_at, claimed_at, UTC_TIMESTAMP(3)) WHERE company_id = ? AND id = ?', [companyId, l.id]);
          await em.query('UPDATE leads SET owner_user_id = ?, claimed_at = UTC_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [receiver.id, companyId, l.id]);
          await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,?,?,0)', [companyId, l.id, userId, receiver.id, 'redistributed']);
          transferred += 1;
        }
        // one promise per lead and rep: where the receiver already has one, the leaver's is dropped rather than doubled
        await em.query(
          `DELETE r FROM reminders r JOIN reminders x ON x.company_id = r.company_id AND x.lead_id = r.lead_id AND x.user_id = ?
           WHERE r.company_id = ? AND r.user_id = ?`, [receiver.id, companyId, userId]);
        movedReminders = Number(((await em.query('UPDATE reminders SET user_id = ? WHERE company_id = ? AND user_id = ?', [receiver.id, companyId, userId])) as any).affectedRows ?? 0);
        movedReminderCalls = Number(((await em.query(
          `UPDATE bookings SET reminder_owner_user_id = ? WHERE company_id = ? AND reminder_owner_user_id = ? AND status = 'scheduled' AND reminder_call_at IS NULL`, [receiver.id, companyId, userId])) as any).affectedRows ?? 0);
      }
      await em.query("UPDATE users SET status = 'inactive' WHERE id = ?", [userId]);
      const kept = before.transferable - transferred;
      return { ok: true, id: userId, name: t.name, returned: fresh.length, transferred, kept, movedReminders, movedReminderCalls, to: receiver?.name ?? null };
    });
  }
}

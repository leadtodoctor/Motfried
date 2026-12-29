import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { DAY_RE, str } from '../finance/finance.logic';
import { FinanceService } from '../finance/finance.service';
import { ADMIN_STATES, CLOSE_REASON_LABELS, EVERY_DAYS, FIRST_AFTER_DAYS, MAX_TRIES, NO_ANSWER_AFTER_DAYS, OUTCOME_LABELS, searchDigits, STALE_AFTER_DAYS } from './plan-followup.logic';
import { CASE_FROM, CASE_SELECT, NEXT_ON_SQL, PlanFollowupService, STATE_SQL } from './plan-followup.service';

const idList = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/** The dashboard side of the post-visit chase: who is chasing what, handing over, closing, reopening, looking a case up. */
@Injectable()
export class PlanFollowupAdminService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly core: PlanFollowupService, private readonly finance: FinanceService) {}

  private scope(user: TenantPrincipal) {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  /** A team lead sees the cases their team chases, and the unowned ones of their team's units - those are theirs to hand out. */
  private teamSql(s: { all: boolean; teamId: number | null }) {
    if (s.all) return { sql: '', args: [] as any[] };
    if (s.teamId == null) return { sql: ' AND 1 = 0', args: [] as any[] };
    return { sql: ' AND (om.team_id = ? OR (u.id IS NULL AND d.team_id = ?))', args: [s.teamId, s.teamId] };
  }

  private filter(s: ReturnType<PlanFollowupAdminService['scope']>, q: Record<string, any>, today: string) {
    const where = ['c.company_id = ?', 'c.arrived = 1'];
    const args: any[] = [s.companyId];
    const state = ADMIN_STATES.includes(String(q.state)) ? String(q.state) : 'pending';
    if (state !== 'all') { where.push(`${STATE_SQL} = ?`); args.push(state); }
    if (q.userId === 'none') where.push('u.id IS NULL');
    else if (q.userId) { where.push('u.id = ?'); args.push(String(q.userId)); }
    if (q.doctorId) { where.push('c.doctor_id = ?'); args.push(Number(q.doctorId)); }
    if (q.campaignId) { where.push('ld.campaign_id = ?'); args.push(Number(q.campaignId)); }
    if (q.origin === 'system') where.push('c.booking_id IS NOT NULL');
    else if (q.origin === 'manual') where.push('c.booking_id IS NULL');
    if (q.due === '1') { where.push(`${NEXT_ON_SQL} <= ?`); args.push(today); }
    if (DAY_RE.test(String(q.from || ''))) { where.push('c.day >= ?'); args.push(String(q.from)); }
    if (DAY_RE.test(String(q.to || ''))) { where.push('c.day <= ?'); args.push(String(q.to)); }
    const text = str(q.q, 60);
    if (text) {
      // the case, its lead (name, every number, notes) and its campaign; a number matches with or without its leading zero
      const like = `%${text}%`;
      const digits = searchDigits(text);
      const num = digits.length >= 4 ? `%${digits}%` : null;
      where.push(`(c.case_name LIKE ? OR c.clinic_name LIKE ? OR d.name LIKE ? OR ld.name LIKE ? OR ld.alt_name LIKE ? OR cg.name LIKE ? OR c.notes LIKE ?
        OR c.phone LIKE ? OR ld.phone LIKE ?${num ? ' OR c.phone LIKE ? OR ld.phone LIKE ? OR ld.whatsapp_phone LIKE ? OR ld.alt_phone LIKE ?' : ''})`);
      args.push(like, like, like, like, like, like, like, like, like);
      if (num) args.push(num, num, num, num);
    }
    const t = this.teamSql(s);
    return { where: where.join(' AND ') + t.sql, args: [...args, ...t.args], state };
  }

  async list(user: TenantPrincipal, q: Record<string, any>) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    await this.finance.syncCases(s.companyId);
    const today = cairoDay();
    const f = this.filter(s, q, today);
    const order = f.state === 'pending' ? `${NEXT_ON_SQL}, c.day, c.id` : 'c.day DESC, c.id DESC';
    const rows = await this.ds.query(`${CASE_SELECT} WHERE ${f.where} ORDER BY ${order} LIMIT 2000`, f.args);
    const all = await this.ds.query(`${CASE_SELECT} WHERE ${this.filter(s, { ...q, state: 'all', due: null }, today).where}`, this.filter(s, { ...q, state: 'all', due: null }, today).args);
    const summary = { examined: 0, started: 0, startedAfterFollowup: 0, pending: 0, due: 0, unowned: 0, closed: 0 };
    for (const r of all) {
      summary.examined++;
      if (r.state === 'started') { summary.started++; if (Number(r.followups) > 0) summary.startedAfterFollowup++; }
      else if (r.state === 'closed') summary.closed++;
      else { summary.pending++; if (r.nextOn <= today) summary.due++; if (!r.ownerUserId) summary.unowned++; }
    }
    const t = this.teamSql(s);
    // everyone who holds a case, whatever the filters, so the page can switch from one rep to another
    const reps = await this.ds.query(`SELECT DISTINCT u.id, u.name ${CASE_FROM} WHERE c.company_id = ? AND c.arrived = 1 AND u.id IS NOT NULL${t.sql} ORDER BY u.name, u.id`, [s.companyId, ...t.args]);
    return {
      cases: await this.core.shape(s.companyId, rows, today), summary, reps, outcomeLabels: OUTCOME_LABELS, closeReasonLabels: CLOSE_REASON_LABELS,
      rules: { firstAfterDays: FIRST_AFTER_DAYS, everyDays: EVERY_DAYS, noAnswerAfterDays: NO_ANSWER_AFTER_DAYS, maxTries: MAX_TRIES, staleAfterDays: STALE_AFTER_DAYS },
    };
  }

  /** Hands the chase to another rep. The credit - and the bonus - stays where it was. */
  async transfer(user: TenantPrincipal, body: Record<string, any>) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    const [target] = await this.ds.query(
      "SELECT u.id, u.name, cm.team_id AS teamId FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND u.status IN ('active','pending')",
      [s.companyId, String(body?.toUserId ?? '')],
    );
    if (!target) throw new BadRequestException('اختر موظف مبيعات نشطًا');
    if (!s.all && Number(target.teamId) !== s.teamId) throw new ForbiddenException('الموظف ليس في فريقك');
    const ids = idList(body?.caseIds);
    if (!ids.length) throw new BadRequestException('اختار حالات تتنقل');
    let moved = 0;
    for (const id of ids) {
      const c = await this.core.caseRow(s.companyId, id);
      if (!c || c.state !== 'pending') continue;
      if (!s.all && !this.core.inTeam(c, s.teamId)) continue;
      if (c.assignedUserId === target.id) continue;
      await this.ds.query('UPDATE fin_cases SET followup_user_id = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [target.id, s.companyId, id]);
      moved++;
    }
    return { ok: true, moved, skipped: ids.length - moved, toName: target.name };
  }

  async close(user: TenantPrincipal, body: Record<string, any>, now = new Date()) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    const ids = idList(body?.caseIds);
    if (!ids.length) throw new BadRequestException('اختار حالات تتقفل');
    let closed = 0;
    for (const id of ids) {
      const c = await this.core.caseRow(s.companyId, id);
      if (!c || c.state !== 'pending') continue;
      if (!s.all && !this.core.inTeam(c, s.teamId)) continue;
      await this.core.closeCase(this.ds, s.companyId, id, 'admin', now);
      closed++;
    }
    return { ok: true, closed, skipped: ids.length - closed };
  }

  /** Back on the list, due today, with its tries starting over. */
  async reopen(user: TenantPrincipal, caseId: number, now = new Date()) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    const c = await this.core.caseRow(s.companyId, caseId);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    if (!s.all && !this.core.inTeam(c, s.teamId)) throw new ForbiddenException('الحالة ليست في فريقك');
    if (c.state !== 'closed') throw new BadRequestException('الحالة غير مغلقة');
    if (c.closedReason === 'twin_started') {
      const twin = await this.finance.startedTwinOf(s.companyId, { id: c.caseId, case_name: c.caseName, phone: c.phones.join(',') });
      if (twin) throw new BadRequestException(this.finance.twinMessage(twin));
    }
    await this.ds.query(
      'UPDATE fin_cases SET followup_closed_at = NULL, followup_closed_reason = NULL, followup_reopened_at = ?, followup_next_on = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?',
      [now, cairoDay(now), s.companyId, caseId],
    );
    return { ok: true, case: await this.core.caseRow(s.companyId, caseId) };
  }

  /** The "الخطة العلاجية" page: look a case up by name or number, whoever holds it. */
  async search(user: TenantPrincipal, qRaw: unknown) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    await this.finance.syncCases(s.companyId);
    const text = str(qRaw, 60);
    if (!text) return { q: '', cases: [] };
    const like = `%${text}%`;
    const digits = searchDigits(text);
    const byNumber = digits.length >= 4 ? `%${digits}%` : null;
    const t = this.teamSql(s);
    const rows = await this.ds.query(
      `${CASE_SELECT}
       WHERE c.company_id = ? AND c.arrived = 1 ${t.sql}
         AND (c.case_name LIKE ? OR ld.name LIKE ? OR c.clinic_name LIKE ? OR d.name LIKE ?
              OR (? IS NOT NULL AND (c.phone LIKE ? OR ld.phone LIKE ? OR ld.whatsapp_phone LIKE ? OR ld.alt_phone LIKE ?)))
       ORDER BY c.day DESC, c.id DESC LIMIT 100`,
      [s.companyId, ...t.args, like, like, like, like, byNumber, byNumber, byNumber, byNumber, byNumber],
    );
    return { q: text, cases: await this.core.shape(s.companyId, rows, cairoDay()) };
  }

  /** «الزيارة» and «المكالمة القادمة» corrected from the table. */
  async edit(user: TenantPrincipal, caseId: number, body: Record<string, any>) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    return this.core.editCase(s.companyId, caseId, body ?? {}, { scoped: !s.all, teamId: s.teamId });
  }

  /** A note written from the dashboard; it shows in «الملاحظات» beside the rep's. */
  async note(user: TenantPrincipal, caseId: number, text: unknown) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    return this.core.addNote(s.companyId, caseId, user.id, text, { scoped: !s.all, teamId: s.teamId });
  }

  async setStarted(user: TenantPrincipal, caseId: number, started: unknown) {
    const s = this.scope(user);
    await this.core.assertEnabled(s.companyId);
    if (typeof started !== 'boolean') throw new BadRequestException('started لازم يكون true أو false');
    return this.core.setPlanStarted(s.companyId, caseId, started, user.id, { scoped: !s.all, teamId: s.teamId });
  }
}

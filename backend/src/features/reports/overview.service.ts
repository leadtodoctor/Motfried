import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { RepTodoService } from '../../modules/mobile/claim/rep-todo.service';
import { PerformanceAdminService } from '../performance/performance-admin.service';
import { idOrNull, isoDateOrNull, n, reportScope, ReportScope, teamClause } from './scope';
import { liveUserId } from '../../common/users/live-user';
import { COUNTED_RETURNS } from '../leads/lead-returns';

/** How few outbound phone calls in a day reads as "barely worked" on the overview. */
export const LOW_WORK_CALLS = 20;
/** The call results the overview's split counts: a lead's own outcomes, never a reminder's or an attendance. */
export const ACTIVITY_OUTCOMES = ['very_interested', 'interested', 'follow_up', 'booked', 'not_interested', 'no_answer', 'unreachable'];
const OPEN = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up'];
const SOURCE_KIND: Record<string, string> = { sheet: 'sheet', public_form: 'link', manual_rep: 'rep', upload: 'upload' };
const marks = (a: unknown[]) => a.map(() => '?').join(',');
const LEAD_JOIN = 'JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)';

export interface OverviewQuery { doctorId?: string; campaignId?: string; repId?: string; date?: string; fromDate?: string; toDate?: string }

interface Filters { doctorId: number | null; campaignId: number | null; repId: string | null }

/** The management dashboard: lead counts by status, and the day's arrivals, activity, reps and loose ends. */
@Injectable()
export class OverviewService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly perfAdmin: PerformanceAdminService,
    private readonly todo: RepTodoService,
  ) {}

  private filters(q: OverviewQuery): Filters {
    return { doctorId: idOrNull(q.doctorId), campaignId: idOrNull(q.campaignId), repId: q.repId ? String(q.repId) : null };
  }

  /** WHERE pieces on a leads alias `l` joined to campaigns `c` and doctors `d`. A campaign stands in for its doctor. */
  private leadWhere(s: ReportScope, f: Filters, ownerColumn = 'l.owner_user_id', withArchived = true) {
    const t = teamClause(s, 'd.team_id');
    // the «deleted» (archived) leads stay out of the lead counts; work done on them (bookings, visits) still counts
    const where = withArchived ? ['l.company_id = ?'] : ["l.company_id = ?", "l.status <> 'archived'"];
    const params: any[] = [s.companyId];
    if (f.campaignId) { where.push('c.id = ?'); params.push(f.campaignId); } else if (f.doctorId) { where.push('d.id = ?'); params.push(f.doctorId); }
    if (f.repId) { where.push(`${ownerColumn} = ?`); params.push(f.repId); }
    return { where: where.join(' AND ') + t.sql, params: [...params, ...t.params] };
  }

  // ───────────────────────────── overview ─────────────────────────────

  async overview(user: TenantPrincipal, q: OverviewQuery) {
    const s = reportScope(user);
    const f = this.filters(q);
    const w = this.leadWhere(s, f, 'l.owner_user_id', false);
    const statusCounts: any[] = await this.ds.query(`SELECT l.status, COUNT(*) AS count FROM leads l ${LEAD_JOIN} WHERE ${w.where} GROUP BY l.status`, w.params);
    const [calls] = await this.ds.query(
      `SELECT COUNT(*) AS count FROM call_results cr JOIN leads l ON l.company_id = cr.company_id AND l.id = cr.lead_id ${LEAD_JOIN} WHERE cr.kind = 'lead' AND ${w.where}`,
      w.params,
    );
    const filtered = f.campaignId || f.doctorId || f.repId;
    let repCount: number;
    if (filtered) {
      const [r] = await this.ds.query(`SELECT COUNT(DISTINCT l.owner_user_id) AS count FROM leads l ${LEAD_JOIN} WHERE ${w.where}`, w.params);
      repCount = n(r.count);
    } else {
      const t = teamClause(s, 'cm.team_id');
      const [r] = await this.ds.query(`SELECT COUNT(*) AS count FROM company_memberships cm WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUserId('cm.user_id')}${t.sql}`, [s.companyId, ...t.params]);
      repCount = n(r.count);
    }
    const counts = statusCounts.map((r) => ({ status: r.status, count: n(r.count) }));
    return { total: counts.reduce((a, b) => a + b.count, 0), statusCounts: counts, totalCalls: n(calls.count), repCount };
  }

  // ───────────────────────────── the day ─────────────────────────────

  async day(user: TenantPrincipal, q: OverviewQuery) {
    const s = reportScope(user);
    const f = this.filters(q);
    const now = new Date();
    const date = isoDateOrNull(q.date) ?? cairoDay(now);
    const isToday = date === cairoDay(now);
    const fromDate = isoDateOrNull(q.fromDate);
    const toDate = isoDateOrNull(q.toDate);
    // New leads: the day by default, the filter bar's range when set (a from-only range reaches today).
    const from = fromDate || (toDate ? null : date);
    const to = toDate || (fromDate ? null : date);

    const leadsToday = await this.arrivals(s, f, from, to, !!(fromDate || toDate));
    const activity = await this.activity(s, f, from, to);
    const reps = await this.repRows(user, s, date, isToday, now);
    const sheets = await this.sheets(s, f, date);
    const noShow = await this.noShowAfterConfirm(s, f, fromDate, toDate, date);
    return { date, isToday, lowWorkCalls: LOW_WORK_CALLS, leadsToday, activity, reps, sheets, noShowAfterConfirm: noShow };
  }

  private async arrivals(s: ReportScope, f: Filters, from: string | null, to: string | null, isRange: boolean) {
    const w = this.leadWhere(s, f, 'l.owner_user_id', false);
    const where = [w.where];
    const params = [...w.params];
    if (from) { where.push('l.created_at >= ?'); params.push(cairoDayRange(from).start); }
    if (to) { where.push('l.created_at < ?'); params.push(cairoDayRange(to).end); }
    const rows: any[] = await this.ds.query(
      `SELECT l.source, d.id AS doctorId, d.name AS doctorName, c.id AS campaignId, c.name AS campaignName, l.owner_user_id AS repId, u.name AS repName, COUNT(*) AS n, COALESCE(SUM(l.version > 1), 0) AS again,
              COALESCE(SUM(EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.kind = 'lead')), 0) AS called
       FROM leads l ${LEAD_JOIN} LEFT JOIN users u ON u.id = l.owner_user_id
       WHERE ${where.join(' AND ')} GROUP BY l.source, d.id, d.name, c.id, c.name, l.owner_user_id, u.name`,
      params,
    );
    const bySource: Record<string, number> = { sheet: 0, link: 0, rep: 0, import: 0, upload: 0, manual: 0 };
    const byDoctor = new Map<number, { doctorId: number; doctorName: string; n: number; returned: number }>();
    // the same arrivals by campaign, each with the unit it belongs to: the overview's "per campaign" chips
    const byCampaign = new Map<number, { campaignId: number; campaignName: string; doctorId: number | null; doctorName: string | null; n: number; returned: number }>();
    const detail = rows.map((r) => {
      const kind = SOURCE_KIND[r.source] ?? 'manual';
      // a later version of a person is counted with «مسترجع» below (its lead_returns row), not as a new lead; a rep's
      // own view has no «مسترجع», so there it stays a lead of theirs
      const count = n(r.n) - (f.repId ? 0 : n(r.again));
      bySource[kind] += count;
      const d = byDoctor.get(Number(r.doctorId)) ?? { doctorId: Number(r.doctorId), doctorName: r.doctorName, n: 0, returned: 0 };
      d.n += count;
      byDoctor.set(d.doctorId, d);
      const cid = Number(r.campaignId);
      const cg = byCampaign.get(cid) ?? { campaignId: cid, campaignName: r.campaignName, doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName ?? null, n: 0, returned: 0 };
      cg.n += count;
      byCampaign.set(cid, cg);
      return { kind, doctorId: Number(r.doctorId), doctorName: r.doctorName, repId: r.repId, repName: r.repName, n: count, called: n(r.called) };
    });
    // people who registered again with a number the company had: no new lead, counted for the doctor registered for
    let returned = 0;
    if (!f.repId) {
      const t = teamClause(s, 'd.team_id');
      const rw = ['r.company_id = ?', `r.action IN (${marks(COUNTED_RETURNS)})`];
      const rp: any[] = [s.companyId, ...COUNTED_RETURNS];
      if (f.campaignId) { rw.push('c.id = ?'); rp.push(f.campaignId); } else if (f.doctorId) { rw.push('d.id = ?'); rp.push(f.doctorId); }
      if (from) { rw.push('r.registered_at >= ?'); rp.push(cairoDayRange(from).start); }
      if (to) { rw.push('r.registered_at < ?'); rp.push(cairoDayRange(to).end); }
      const back: any[] = await this.ds.query(
        `SELECT d.id AS doctorId, d.name AS doctorName, c.id AS campaignId, c.name AS campaignName, COUNT(*) AS n
           FROM lead_returns r JOIN campaigns c ON c.company_id = r.company_id AND c.id = r.campaign_id
           LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(r.doctor_id, c.doctor_id)
          WHERE ${rw.join(' AND ')}${t.sql} GROUP BY d.id, d.name, c.id, c.name`,
        [...rp, ...t.params],
      );
      for (const r of back) {
        const count = n(r.n);
        returned += count;
        const d = byDoctor.get(Number(r.doctorId)) ?? { doctorId: Number(r.doctorId), doctorName: r.doctorName, n: 0, returned: 0 };
        d.returned += count;
        byDoctor.set(d.doctorId, d);
        const cid = Number(r.campaignId);
        const cg = byCampaign.get(cid) ?? { campaignId: cid, campaignName: r.campaignName, doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName ?? null, n: 0, returned: 0 };
        cg.returned += count;
        byCampaign.set(cid, cg);
      }
    }
    return {
      total: Object.values(bySource).reduce((a, b) => a + b, 0), bySource, returned,
      byDoctor: [...byDoctor.values()].sort((a, b) => b.n + b.returned - (a.n + a.returned)),
      byCampaign: [...byCampaign.values()].sort((a, b) => b.n + b.returned - (a.n + a.returned)),
      period: { from, to, isRange, doctorId: f.doctorId }, detail,
    };
  }

  /**
   * What the period held: bookings made (by the moment saved, credited to the booker), visits (appointments whose day falls
   * in the period, by how each ended), and outcomes (the LAST result recorded on each lead in the period, credited to who
   * recorded it). Started plans come from the accounts' cases (fin_cases).
   */
  private async activity(s: ReportScope, f: Filters, from: string | null, to: string | null) {
    // the rep filter here narrows by who did the work, not by who holds the lead now
    const base = this.leadWhere(s, { ...f, repId: null });
    const joins = `JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${LEAD_JOIN}`;

    const made = [base.where]; const madeP = [...base.params];
    if (from) { made.push('b.created_at >= ?'); madeP.push(cairoDayRange(from).start); }
    if (to) { made.push('b.created_at < ?'); madeP.push(cairoDayRange(to).end); }
    if (f.repId) { made.push('b.booked_by_user_id = ?'); madeP.push(f.repId); }
    const madeRows: any[] = await this.ds.query(
      `SELECT b.booked_by_user_id AS repId, ur.name AS repName, d.id AS doctorId, d.name AS doctorName, COUNT(*) AS n, COALESCE(SUM(b.status = 'cancelled'), 0) AS cancelled
       FROM bookings b ${joins} LEFT JOIN users ur ON ur.id = b.booked_by_user_id WHERE ${made.join(' AND ')} GROUP BY b.booked_by_user_id, ur.name, d.id, d.name`,
      madeP,
    );

    const visit = [base.where]; const visitP = [...base.params];
    if (from) { visit.push('b.scheduled_for >= ?'); visitP.push(cairoDayRange(from).start); }
    if (to) { visit.push('b.scheduled_for < ?'); visitP.push(cairoDayRange(to).end); }
    if (f.repId) { visit.push('b.booked_by_user_id = ?'); visitP.push(f.repId); }
    const visitRows: any[] = await this.ds.query(
      `SELECT b.booked_by_user_id AS repId, ur.name AS repName, d.id AS doctorId, d.name AS doctorName, b.status, COUNT(*) AS n
       FROM bookings b ${joins} LEFT JOIN users ur ON ur.id = b.booked_by_user_id WHERE ${visit.join(' AND ')} GROUP BY b.booked_by_user_id, ur.name, d.id, d.name, b.status`,
      visitP,
    );
    const visits = { total: 0, examined: 0, noShow: 0, cancelled: 0, unrecorded: 0 };
    for (const r of visitRows) {
      const c = n(r.n);
      visits.total += c;
      if (r.status === 'examined') visits.examined += c; else if (r.status === 'no_show') visits.noShow += c; else if (r.status === 'cancelled') visits.cancelled += c; else visits.unrecorded += c;
    }

    const out = [`cr.outcome IN (${marks(ACTIVITY_OUTCOMES)})`, "cr.kind <> 'reminder'", base.where]; const outP: any[] = [...ACTIVITY_OUTCOMES, ...base.params];
    if (from) { out.push('cr.created_at >= ?'); outP.push(cairoDayRange(from).start); }
    if (to) { out.push('cr.created_at < ?'); outP.push(cairoDayRange(to).end); }
    if (f.repId) { out.push('cr.user_id = ?'); outP.push(f.repId); }
    const outcomeRows: any[] = await this.ds.query(
      `SELECT x.repId, ur.name AS repName, x.doctorId, x.doctorName, x.outcome, COUNT(*) AS n FROM (
         SELECT cr.lead_id, cr.outcome, cr.user_id AS repId, d.id AS doctorId, d.name AS doctorName,
                ROW_NUMBER() OVER (PARTITION BY cr.lead_id ORDER BY cr.created_at DESC, cr.id DESC) AS rn
         FROM call_results cr JOIN leads l ON l.company_id = cr.company_id AND l.id = cr.lead_id ${LEAD_JOIN}
         WHERE ${out.join(' AND ')}) x
       LEFT JOIN users ur ON ur.id = x.repId WHERE x.rn = 1 GROUP BY x.repId, ur.name, x.doctorId, x.doctorName, x.outcome`,
      outP,
    );
    const outcomes: Record<string, number> = Object.fromEntries(ACTIVITY_OUTCOMES.map((o) => [o, 0]));
    let outcomesLeads = 0;
    for (const r of outcomeRows) { outcomes[r.outcome] += n(r.n); outcomesLeads += n(r.n); }

    // Plans started in the period, by the day the start was recorded for: the accounts' case, credited to the rep who booked
    // (or the employee the sheet named) and to the case's unit.
    const st = ['fc.company_id = ?', 'fc.plan_started = 1', 'fc.arrived = 1']; const stP: any[] = [s.companyId];
    if (from) { st.push('fc.plan_started_on >= ?'); stP.push(from); }
    if (to) { st.push('fc.plan_started_on <= ?'); stP.push(to); }
    if (f.repId) { st.push('(fb.booked_by_user_id = ? OR fe.user_id = ?)'); stP.push(f.repId, f.repId); }
    if (f.campaignId) { st.push('fl.campaign_id = ?'); stP.push(f.campaignId); } else if (f.doctorId) { st.push('fd.id = ?'); stP.push(f.doctorId); }
    const stTeam = teamClause(s, 'fd.team_id');
    const startedRows: any[] = await this.ds.query(
      `SELECT COALESCE(fb.booked_by_user_id, fe.user_id) AS repId, COALESCE(ub.name, ue.name, fc.employee_name) AS repName,
              fd.id AS doctorId, COALESCE(fd.name, fc.clinic_name) AS doctorName, COUNT(*) AS n
       FROM fin_cases fc
       LEFT JOIN doctors fd ON fd.company_id = fc.company_id AND fd.id = fc.doctor_id
       LEFT JOIN fin_employees fe ON fe.company_id = fc.company_id AND fe.id = fc.employee_id
       LEFT JOIN bookings fb ON fb.company_id = fc.company_id AND fb.id = fc.booking_id
       LEFT JOIN leads fl ON fl.company_id = fb.company_id AND fl.id = fb.lead_id
       LEFT JOIN users ub ON ub.id = fb.booked_by_user_id
       LEFT JOIN users ue ON ue.id = fe.user_id
       WHERE ${st.join(' AND ')}${stTeam.sql}
       GROUP BY COALESCE(fb.booked_by_user_id, fe.user_id), COALESCE(ub.name, ue.name, fc.employee_name), fd.id, COALESCE(fd.name, fc.clinic_name)`,
      [...stP, ...stTeam.params],
    );

    // by service: the booking's own, else the lead's
    const svc = new Map<string, { name: string; made: number; visits: number; examined: number }>();
    const svcOf = (name: string | null) => { const k = name || 'غير محدد'; if (!svc.has(k)) svc.set(k, { name: k, made: 0, visits: 0, examined: 0 }); return svc.get(k)!; };
    const sj = `${joins} LEFT JOIN services sb ON sb.company_id = b.company_id AND sb.id = b.service_id LEFT JOIN services sl ON sl.company_id = l.company_id AND sl.id = l.service_id`;
    for (const r of await this.ds.query(`SELECT COALESCE(sb.name, sl.name) AS name, COUNT(*) AS n FROM bookings b ${sj} WHERE ${made.join(' AND ')} GROUP BY 1`, madeP)) svcOf(r.name).made += n(r.n);
    for (const r of await this.ds.query(`SELECT COALESCE(sb.name, sl.name) AS name, b.status, COUNT(*) AS n FROM bookings b ${sj} WHERE ${visit.join(' AND ')} GROUP BY 1, b.status`, visitP)) {
      const e = svcOf(r.name);
      if (r.status !== 'cancelled') e.visits += n(r.n);
      if (r.status === 'examined') e.examined += n(r.n);
    }
    const num = (rows: any[]) => rows.map((r) => ({ ...r, n: n(r.n), ...(r.cancelled !== undefined ? { cancelled: n(r.cancelled) } : {}) }));
    return {
      period: { from, to },
      bookingsMade: madeRows.reduce((a, r) => a + n(r.n), 0),
      bookingsMadeCancelled: madeRows.reduce((a, r) => a + n(r.cancelled), 0),
      visits, planStarted: startedRows.reduce((a, r) => a + n(r.n), 0), outcomes, outcomesLeads,
      detail: { made: num(madeRows), visits: num(visitRows), started: num(startedRows), outcomes: num(outcomeRows) },
      services: [...svc.values()].sort((a, b) => b.made + b.visits - (a.made + a.visits)),
    };
  }

  /** Per rep: the day's outbound calls, what is owed, what has been open two days, the "no work" presses. */
  private async repRows(user: TenantPrincipal, s: ReportScope, date: string, isToday: boolean, now: Date) {
    const reps = await this.perfAdmin.repsInScope(user);
    const { start, end } = cairoDayRange(date);
    const staleBefore = cairoDayRange(addDays(date, -1)).start;
    const rows = [];
    for (const rep of reps) {
      const [{ c: calls }] = await this.ds.query("SELECT COUNT(*) AS c FROM call_log_entries WHERE company_id = ? AND user_id = ? AND direction = 'outbound' AND occurred_at >= ? AND occurred_at < ?", [s.companyId, rep.id, start.getTime(), end.getTime()]);
      const [{ c: presses }] = await this.ds.query("SELECT COUNT(*) AS c FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'no_work' AND created_at >= ? AND created_at < ?", [s.companyId, rep.id, start, end]);
      const [{ c: stale }] = await this.ds.query(`SELECT COUNT(*) AS c FROM leads l WHERE l.company_id = ? AND l.owner_user_id = ? AND l.claimed_at IS NOT NULL AND l.claimed_at < ? AND l.status IN (${marks(OPEN)})`, [s.companyId, rep.id, staleBefore, ...OPEN]);
      const todo = isToday ? await this.todo.counts(s.companyId, rep.id, now) : null;
      const callsToday = n(calls);
      const low = callsToday < LOW_WORK_CALLS;
      rows.push({
        id: rep.id, name: rep.name, teamId: rep.teamId, callsToday, low, noWorkPresses: n(presses), todo, stale: n(stale),
        // Work waiting, barely calling, and no word that there is nothing to do.
        warning: isToday && (todo ? todo.total : 0) > 0 && low && n(presses) === 0,
      });
    }
    return rows;
  }

  /** Sheets linked to an active doctor, with what each brought in the last seven days. */
  private async sheets(s: ReportScope, f: Filters, date: string) {
    const t = teamClause(s, 'd.team_id');
    const where = ['s.company_id = ?', 'd.active = 1'];
    const params: any[] = [s.companyId];
    if (f.doctorId) { where.push('d.id = ?'); params.push(f.doctorId); }
    const since = cairoDayRange(addDays(date, -7)).start;
    const rows: any[] = await this.ds.query(
      `SELECT s.id, s.label, s.enabled, s.last_polled_at AS lastPolledAt, s.last_status AS lastStatus, s.last_message AS lastError,
              s.last_added AS lastNewCount, s.total_added AS totalImported, d.id AS doctorId, d.name AS doctorName,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = s.company_id AND l.campaign_id = s.campaign_id AND l.source = 'sheet' AND l.created_at >= ?) AS leads7d
       FROM doctor_sheets s JOIN doctors d ON d.company_id = s.company_id AND d.id = s.doctor_id
       WHERE ${where.join(' AND ')}${t.sql} ORDER BY d.name, s.id`,
      [since, ...params, ...t.params],
    );
    return rows.map((r) => ({ ...r, id: Number(r.id), doctorId: Number(r.doctorId), enabled: Boolean(r.enabled), lastNewCount: n(r.lastNewCount), totalImported: n(r.totalImported), leads7d: n(r.leads7d), lastError: r.lastStatus === 'error' ? r.lastError : null }));
  }

  /** Confirmed on the reminder call, then a no-show: the visit's day in the range, or the last seven days when the bar is empty. */
  private async noShowAfterConfirm(s: ReportScope, f: Filters, fromDate: string | null, toDate: string | null, date: string) {
    const from = fromDate || (toDate ? null : addDays(date, -7));
    const to = toDate || date;
    const base = this.leadWhere(s, { ...f, repId: null });
    const where = ["b.status = 'no_show'", "b.reminder_outcome = 'reminder_confirmed'", base.where];
    const params: any[] = [...base.params];
    if (from) { where.push('b.scheduled_for >= ?'); params.push(cairoDayRange(from).start); }
    where.push('b.scheduled_for < ?'); params.push(cairoDayRange(to).end);
    if (f.repId) { where.push('b.booked_by_user_id = ?'); params.push(f.repId); }
    const rows: any[] = await this.ds.query(
      `SELECT b.id AS bookingId, b.scheduled_for AS at, l.id AS leadId, l.name AS leadName, l.phone AS leadPhone, d.name AS doctorName, u.name AS repName,
              (SELECT r.remind_at FROM reminders r WHERE r.company_id = l.company_id AND r.lead_id = l.id AND r.reason = 'no_show' LIMIT 1) AS nextDayCallAt,
              EXISTS (SELECT 1 FROM bookings x WHERE x.company_id = b.company_id AND x.lead_id = l.id AND x.id <> b.id AND x.created_at > b.created_at AND x.status <> 'cancelled') AS rebooked
       FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${LEAD_JOIN} LEFT JOIN users u ON u.id = b.booked_by_user_id
       WHERE ${where.join(' AND ')} ORDER BY b.scheduled_for DESC LIMIT 60`,
      params,
    );
    return { from, to, rows: rows.map((r) => ({ ...r, bookingId: Number(r.bookingId), leadId: Number(r.leadId), at: sqlStamp(new Date(r.at)), nextDayCallAt: r.nextDayCallAt ? sqlStamp(new Date(r.nextDayCallAt)) : null, rebooked: Boolean(Number(r.rebooked)) })) };
  }
}

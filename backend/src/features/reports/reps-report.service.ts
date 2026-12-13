import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, cairoMonth, cairoMonthBounds, toInstant } from '../../common/clock/cairo-clock';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { PerformanceAdminService } from '../performance/performance-admin.service';
import { ISO_DATE_RE, PerformanceService } from '../performance/performance.service';
import { n, reportScope, ReportScope } from './scope';

const OPEN_LEADS = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up', 'booked', 'examined', 'no_show', 'not_interested', 'unreachable'];
const MAX_DAYS = 93;

@Injectable()
export class RepsReportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly perf: PerformanceService,
    private readonly perfAdmin: PerformanceAdminService,
  ) {}

  private async repOrFail(s: ReportScope, userId: string) {
    const [rep] = await this.ds.query(
      `SELECT u.id, u.name, u.phone, cm.team_id AS teamId FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ? AND cm.role = 'sales'`,
      [s.companyId, userId],
    );
    if (!rep) throw new NotFoundException('الموظف غير موجود');
    if (!s.all && (s.teamId === null || Number(rep.teamId) !== s.teamId)) throw new ForbiddenException('الموظف ليس في فريقك');
    return { id: rep.id as string, name: rep.name as string, phone: rep.phone as string | null, teamId: rep.teamId === null ? null : Number(rep.teamId) };
  }

  /** The team page: each rep's lead count, outcomes, the phone's own outbound calls, and today's numbers. */
  async list(user: TenantPrincipal) {
    const s = reportScope(user);
    const reps = await this.perfAdmin.repsInScope(user);
    const today = cairoDay();
    const { start, end } = cairoDayRange(today);
    const out = [];
    for (const rep of reps) {
      const [{ c: leadCount }] = await this.ds.query('SELECT COUNT(*) AS c FROM leads WHERE company_id = ? AND owner_user_id = ?', [s.companyId, rep.id]);
      const [{ c: outcomeCount }] = await this.ds.query("SELECT COUNT(*) AS c FROM call_results WHERE company_id = ? AND user_id = ? AND kind = 'lead'", [s.companyId, rep.id]);
      const [{ c: callCount }] = await this.ds.query(
        "SELECT COUNT(*) AS c FROM call_log_entries e JOIN leads l ON l.company_id = e.company_id AND l.id = e.lead_id WHERE e.company_id = ? AND e.user_id = ? AND e.direction = 'outbound' AND l.owner_user_id = ?",
        [s.companyId, rep.id, rep.id],
      );
      const statusBreakdown = (await this.ds.query('SELECT status, COUNT(*) AS c FROM leads WHERE company_id = ? AND owner_user_id = ? GROUP BY status', [s.companyId, rep.id])).map((r: any) => ({ status: r.status, c: n(r.c) }));
      const [stat] = await this.ds.query('SELECT * FROM daily_stats WHERE company_id = ? AND user_id = ? AND stat_date = ?', [s.companyId, rep.id, today]);
      const [c] = await this.ds.query(
        `SELECT COUNT(*) AS total, SUM(direction = 'outbound' AND duration_seconds > 0) AS outboundAnswered, SUM(direction = 'outbound' AND duration_seconds = 0) AS outboundRings,
                SUM(direction = 'inbound') AS inbound, SUM(CASE WHEN direction = 'outbound' THEN duration_seconds ELSE 0 END) AS outboundTalk,
                SUM(CASE WHEN direction = 'inbound' THEN duration_seconds ELSE 0 END) AS inboundTalk
         FROM call_log_entries WHERE company_id = ? AND user_id = ? AND occurred_at >= ? AND occurred_at < ?`,
        [s.companyId, rep.id, start.getTime(), end.getTime()],
      );
      out.push({
        id: rep.id, name: rep.name, teamId: rep.teamId, appVersion: null, lastSeenAt: null,
        leadCount: n(leadCount), callCount: n(callCount), outcomeCount: n(outcomeCount), statusBreakdown,
        todayStats: stat ?? null,
        // straight from the synced log, the rows the call-log page lists; the phone's summary lags behind it
        todayCalls: n(c.total) > 0 ? { outboundAnswered: n(c.outboundAnswered), outboundRings: n(c.outboundRings), inbound: n(c.inbound), outboundTalk: n(c.outboundTalk), inboundTalk: n(c.inboundTalk) } : null,
      });
    }
    return { reps: out };
  }

  /** One rep's month: outcomes recorded (real calls only), the phone's totals, and the doctors they draw from. */
  async monthly(user: TenantPrincipal, repId: string, monthRaw?: string) {
    if (monthRaw !== undefined && !/^\d{4}-\d{2}$/.test(String(monthRaw))) throw new BadRequestException('الشهر لازم يكون بصيغة YYYY-MM');
    const s = reportScope(user);
    const rep = await this.repOrFail(s, repId);
    const month = monthRaw || cairoMonth();
    const doctors = (await this.ds.query(
      `SELECT d.id, d.name FROM user_doctors ud JOIN doctors d ON d.company_id = ud.company_id AND d.id = ud.doctor_id WHERE ud.company_id = ? AND ud.user_id = ? ORDER BY d.id`,
      [s.companyId, rep.id],
    )).map((d: any) => ({ id: Number(d.id), name: d.name }));
    const b = cairoMonthBounds(month);
    const statusBreakdown = (await this.ds.query(
      "SELECT outcome AS status, COUNT(*) AS c FROM call_results WHERE company_id = ? AND user_id = ? AND kind = 'lead' AND created_at >= ? AND created_at < ? GROUP BY outcome",
      [s.companyId, rep.id, toInstant(b.startUtc), toInstant(b.endUtc)],
    )).map((r: any) => ({ status: r.status, c: n(r.c) }));
    const [t] = await this.ds.query(
      `SELECT COALESCE(SUM(answered_count),0) AS answeredCount, COALESCE(SUM(no_answer_count),0) AS noAnswerCount, COALESCE(SUM(talk_seconds),0) AS talkSeconds,
              COALESCE(SUM(incoming_count),0) AS incomingCount, COALESCE(SUM(missed_count),0) AS missedCount, COALESCE(SUM(outgoing_count),0) AS outgoingCount,
              COALESCE(SUM(incoming_talk_seconds),0) AS incomingTalkSeconds, COUNT(*) AS daysActive
       FROM daily_stats WHERE company_id = ? AND user_id = ? AND stat_date LIKE ?`,
      [s.companyId, rep.id, `${month}-%`],
    );
    const d = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, n(v)])) as Record<string, number>;
    // The phone's counts fold incoming calls in; the rep's own are the outbound share, never below zero.
    const dailyTotals = {
      ...d,
      outboundAnswered: Math.max(0, d.answeredCount - d.incomingCount),
      outboundUnanswered: Math.max(0, d.noAnswerCount - d.missedCount),
      inbound: d.incomingCount,
      outboundTalkSeconds: Math.max(0, d.talkSeconds - d.incomingTalkSeconds),
    };
    return { rep: { id: rep.id, name: rep.name, phone: rep.phone }, doctors, month, totalCalls: statusBreakdown.reduce((a: number, x: any) => a + x.c, 0), statusBreakdown, dailyTotals };
  }

  /**
   * One rep's days, each as the phone reported it and as the target judged it. Every day in the range is listed, reported
   * or not: a day with no row is a day the phone sent nothing, and the badge says why that is or is not a problem.
   */
  async daily(user: TenantPrincipal, repId: string, fromRaw?: string, toRaw?: string) {
    const s = reportScope(user);
    const rep = await this.repOrFail(s, repId);
    const to = ISO_DATE_RE.test(String(toRaw || '')) ? (toRaw as string) : cairoDay();
    const from = ISO_DATE_RE.test(String(fromRaw || '')) ? (fromRaw as string) : addDays(to, -29);
    if (from > to) throw new BadRequestException('من بعد إلى');
    if (addDays(from, MAX_DAYS - 1) < to) throw new BadRequestException('أقصى مدة ٩٣ يوم');
    const stats: any[] = await this.ds.query('SELECT * FROM daily_stats WHERE company_id = ? AND user_id = ? AND stat_date >= ? AND stat_date <= ?', [s.companyId, rep.id, from, to]);
    const byDate = new Map(stats.map((r) => [r.stat_date as string, r]));
    const target = await this.perf.targetOf(s.companyId, rep.id);

    const days = [];
    for (let d = to; d >= from; d = addDays(d, -1)) {
      const r = byDate.get(d) ?? null;
      const badge = await this.perf.badge(s.companyId, rep.id, d);
      const calls = r ? Math.max(0, r.answered_count + r.no_answer_count - (r.missed_count || 0)) : 0;
      const minutes = r ? Math.floor(r.talk_seconds / 60) : 0;
      const fractions: number[] = [];
      if (target?.callsTarget) fractions.push(calls / target.callsTarget);
      if (target?.minutesTarget) fractions.push(minutes / target.minutesTarget);
      days.push({
        date: d, reported: !!r, calls,
        answered: r ? r.answered_count : 0, noAnswer: r ? r.no_answer_count : 0, outgoing: r ? r.outgoing_count : 0, incoming: r ? r.incoming_count : 0, missed: r ? r.missed_count : 0,
        outboundAnswered: r ? Math.max(0, r.answered_count - (r.incoming_count || 0)) : 0,
        outboundUnanswered: r ? Math.max(0, r.no_answer_count - (r.missed_count || 0)) : 0,
        inbound: r ? r.incoming_count || 0 : 0,
        outboundTalkSeconds: r ? Math.max(0, r.talk_seconds - (r.incoming_talk_seconds || 0)) : 0,
        talkSeconds: r ? r.talk_seconds : 0, minutes, incomingTalkSeconds: r ? r.incoming_talk_seconds : 0,
        activeWorkSeconds: r ? r.active_work_seconds : 0, lineSeconds: r ? r.line_seconds || 0 : 0, ringAllSeconds: r ? r.ring_all_seconds || 0 : 0,
        outgoingLineSeconds: r ? r.outgoing_line_seconds || 0 : 0, incomingLineSeconds: r ? r.incoming_line_seconds || 0 : 0, workStartAt: r ? r.work_start_at : null, workEndAt: r ? r.work_end_at : null,
        ringAvgSeconds: r && r.ring_sample_count > 0 ? Math.round(r.ring_seconds_total / r.ring_sample_count) : null,
        reportedAt: r ? r.updated_at : null,
        // from the bookings table, not the phone
        bookingsMade: await this.perf.bookingsMade(s.companyId, rep.id, d),
        achievedPct: fractions.length ? Math.round(Math.min(...fractions) * 100) : null,
        badge,
      });
    }
    const reported = days.filter((x) => x.reported);
    const sum = (rows: any[], k: string) => rows.reduce((a, x) => a + x[k], 0);
    const totals = {
      daysReported: reported.length, calls: sum(reported, 'calls'), answered: sum(reported, 'answered'),
      outboundAnswered: sum(reported, 'outboundAnswered'), outboundUnanswered: sum(reported, 'outboundUnanswered'), inbound: sum(reported, 'inbound'),
      outboundTalkSeconds: sum(reported, 'outboundTalkSeconds'), bookingsMade: sum(days, 'bookingsMade'),
      talkSeconds: sum(reported, 'talkSeconds'), activeWorkSeconds: sum(reported, 'activeWorkSeconds'),
      lineSeconds: sum(reported, 'lineSeconds'), ringAllSeconds: sum(reported, 'ringAllSeconds'),
      outgoingLineSeconds: sum(reported, 'outgoingLineSeconds'), incomingLineSeconds: sum(reported, 'incomingLineSeconds'),
      goodDays: days.filter((x) => x.badge.status === 'good').length, badDays: days.filter((x) => x.badge.status === 'bad').length,
    };
    return { rep: { id: rep.id, name: rep.name, phone: rep.phone, teamId: rep.teamId }, from, to, target, days, totals };
  }
}

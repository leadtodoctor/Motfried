import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDateTime, cairoDay, cairoParts } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { liveUser, liveUserId } from '../../common/users/live-user';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;
const MAX_ROWS = 200_000;

export interface AnalyticsQuery { from?: string; to?: string; repId?: string; direction?: string; recording?: string; campaignId?: string; doctorId?: string; compare?: string }

/** How each number is worked out; sent with the data so the page can say it. */
export const KPI_DEFINITIONS: Record<string, string> = {
  total: 'كل المكالمات المتزامنة من هواتف الفريق في الفترة (صادرة وواردة وفائتة).',
  answered: 'المكالمات التي استمرت ثانية أو أكثر (صادرة أو واردة) حسب سجل الهاتف.',
  unanswered: 'المكالمات الصادرة التي انتهت دون رد (المدة صفر).',
  answerRate: 'الصادرة المُجابة ÷ كل الصادرة.',
  avgDuration: 'إجمالي مدة المكالمات المُجابة ÷ عددها.',
  withRecording: 'المكالمات المُجابة التي رُفع تسجيلها (نفس المكالمة على نفس الهاتف).',
  unmatched: 'المكالمات التي لم يُعثر لرقمها على ليد في الشركة.',
  bookings: 'الحجوزات التي سجّلها الموظف في الفترة (من صفحة الحجوزات).',
  conversion: 'الحجوزات ÷ عدد الليدز المختلفة التي تحدّث معها الموظف (مكالمة مُجابة).',
  leadsReceived: 'عدد الليدز المختلفة التي استلمها الموظف في الفترة (سحبها من المخزون أو حُوّلت إليه).',
  leadsBooked: 'عدد الليدز المختلفة التي سجّل لها الموظف حجزًا في الفترة.',
  leadsExamined: 'عدد الليدز المختلفة من حجوزات الموظف التي حضرت الكشف، وموعد كشفها داخل الفترة.',
  leadsPlanStarted: 'من الليدز التي حضرت الكشف: عدد من بدأ الخطة العلاجية (حسب الحسابات).',
  examToPlan: 'من بدأ الخطة العلاجية ÷ من حضر الكشف.',
  bestHour: 'الساعة التي حققت أعلى نسبة رد على المكالمات الصادرة، من الساعات التي فيها 20 مكالمة صادرة على الأقل.',
};

/** Fewer outgoing calls than this in an hour and its answer rate is noise, so it cannot be the best hour. */
const BEST_HOUR_MIN_CALLS = 20;

interface Row { userId: string; repName: string; direction: string; dur: number; at: number; phone: string; leadId: number | null; hasRec: number }

/**
 * Call analytics from the calls the app already syncs (call_log_entries), the recordings (call_recordings) and the
 * bookings. Read-only: nothing here changes a lead, a result or a booking. Every query is limited to the caller's
 * company (and team, without scope.all_teams).
 */
@Injectable()
export class CallAnalyticsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private range(q: AnalyticsQuery) {
    const today = cairoDay();
    const from = ISO.test(String(q.from ?? '')) ? (q.from as string) : addDays(today, -6);
    const to = ISO.test(String(q.to ?? '')) ? (q.to as string) : today;
    if (to < from) throw new BadRequestException('تاريخ النهاية قبل البداية');
    const days = Math.round((cairoDateTime(to).getTime() - cairoDateTime(from).getTime()) / 86400000) + 1;
    if (days > MAX_DAYS) throw new BadRequestException('أقصى فترة سنة واحدة');
    return { from, to, days, start: cairoDateTime(from, '00:00'), end: cairoDateTime(addDays(to, 1), '00:00') };
  }

  private scope(user: TenantPrincipal, q: AnalyticsQuery) {
    const companyId = tenantScope(user) as string;
    // stopped staff are left out of the per-rep numbers and the rep filter
    const where: string[] = ['e.company_id = ?', liveUserId('e.user_id')];
    const params: unknown[] = [companyId];
    if (!hasPermission(user, 'scope.all_teams')) {
      if (user.team_id == null) where.push('1 = 0');
      else { where.push('cm.team_id = ?'); params.push(user.team_id); }
    }
    if (q.repId) { where.push('e.user_id = ?'); params.push(String(q.repId)); }
    return { companyId, where, params };
  }

  /**
   * The period's numbers, and with `compare=1` the same numbers for the period of the same length just before it
   * (KPIs only), so each tile can show its change.
   */
  async analytics(user: TenantPrincipal, q: AnalyticsQuery) {
    const current = await this.compute(user, q);
    if (q.compare !== '1') return { ...current, previous: null };
    const r = this.range(q);
    const prevTo = addDays(r.from, -1);
    const prevFrom = addDays(r.from, -r.days);
    const prev = await this.compute(user, { ...q, from: prevFrom, to: prevTo });
    return { ...current, previous: { from: prev.from, to: prev.to, kpi: prev.kpi, truncated: prev.truncated } };
  }

  private async compute(user: TenantPrincipal, q: AnalyticsQuery) {
    const r = this.range(q);
    const s = this.scope(user, q);
    // only calls with a lead of the company: a call with any other number counts nowhere
    const where = [...s.where, 'e.lead_id IS NOT NULL', 'e.occurred_at >= ?', 'e.occurred_at < ?'];
    const params = [...s.params, r.start.getTime(), r.end.getTime()];
    const dir = String(q.direction ?? '');
    if (dir === 'outbound' || dir === 'inbound' || dir === 'missed') { where.push('e.direction = ?'); params.push(dir); }
    if (dir === 'answered') where.push('e.duration_seconds > 0');
    if (dir === 'unanswered') where.push("e.direction = 'outbound' AND e.duration_seconds = 0");
    const campaignId = Number(q.campaignId);
    if (Number.isInteger(campaignId) && campaignId > 0) { where.push('l.campaign_id = ?'); params.push(campaignId); }
    const doctorId = Number(q.doctorId);
    if (Number.isInteger(doctorId) && doctorId > 0) { where.push('COALESCE(l.doctor_id, camp.doctor_id) = ?'); params.push(doctorId); }
    const rec = 'EXISTS (SELECT 1 FROM call_recordings cr WHERE cr.company_id = e.company_id AND cr.user_id = e.user_id AND cr.device_call_id = e.device_call_id)';
    if (q.recording === 'with') where.push(rec);
    if (q.recording === 'without') where.push(`e.duration_seconds > 0 AND NOT ${rec}`);

    const rows: Row[] = (
      await this.ds.query(
        `SELECT e.user_id AS userId, u.name AS repName, e.direction, e.duration_seconds AS dur, e.occurred_at AS at, e.phone_number AS phone, e.lead_id AS leadId,
                (e.device_call_id IS NOT NULL AND ${rec}) AS hasRec
           FROM call_log_entries e
           JOIN company_memberships cm ON cm.company_id = e.company_id AND cm.user_id = e.user_id
           JOIN users u ON u.id = e.user_id
           LEFT JOIN leads l ON l.company_id = e.company_id AND l.id = e.lead_id
           LEFT JOIN campaigns camp ON camp.company_id = l.company_id AND camp.id = l.campaign_id
          WHERE ${where.join(' AND ')}
          LIMIT ${MAX_ROWS + 1}`,
        params,
      )
    ).map((x: any) => ({ userId: x.userId, repName: x.repName ?? '—', direction: x.direction, dur: Number(x.dur) || 0, at: Number(x.at), phone: String(x.phone ?? ''), leadId: x.leadId == null ? null : Number(x.leadId), hasRec: Number(x.hasRec) }));
    const truncated = rows.length > MAX_ROWS;
    if (truncated) rows.length = MAX_ROWS;

    // bookings in the period, by who booked them (same company/team/rep scope)
    const bWhere = ['b.company_id = ?', 'b.created_at >= ?', 'b.created_at < ?', liveUserId('b.booked_by_user_id')];
    const bParams: unknown[] = [s.companyId, r.start, r.end];
    if (!hasPermission(user, 'scope.all_teams')) {
      if (user.team_id == null) bWhere.push('1 = 0');
      else { bWhere.push('cm.team_id = ?'); bParams.push(user.team_id); }
    }
    if (q.repId) { bWhere.push('b.booked_by_user_id = ?'); bParams.push(String(q.repId)); }
    const bookingRows: any[] = await this.ds.query(
      `SELECT b.booked_by_user_id AS userId, COUNT(*) AS n FROM bookings b
         JOIN company_memberships cm ON cm.company_id = b.company_id AND cm.user_id = b.booked_by_user_id
        WHERE ${bWhere.join(' AND ')} GROUP BY b.booked_by_user_id`,
      bParams,
    );
    const bookings = new Map<string, number>(bookingRows.map((b) => [String(b.userId), Number(b.n)]));
    const funnel = await this.funnel(user, q, s.companyId, r.start, r.end);

    // local (Cairo) day and hour of each call; the offset is looked up once per UTC hour
    const hourCache = new Map<number, { day: string; hour: number; weekday: number }>();
    const local = (ms: number) => {
      const k = Math.floor(ms / 3600000);
      let v = hourCache.get(k);
      if (!v) {
        const p = cairoParts(new Date(k * 3600000));
        const day = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
        v = { day, hour: p.hour, weekday: new Date(`${day}T12:00:00Z`).getUTCDay() };
        hourCache.set(k, v);
      }
      return v;
    };

    const kpi = { total: 0, outgoing: 0, incoming: 0, missed: 0, answered: 0, unanswered: 0, uniqueNumbers: 0, totalDuration: 0, avgDuration: 0, answerRate: 0, withRecording: 0, withoutRecording: 0, unmatched: 0, bookings: 0 };
    const numbers = new Set<string>();
    const byDay = new Map<string, { total: number; answered: number; missed: number; unanswered: number }>();
    const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    const byHour = Array<number>(24).fill(0);
    const outByHour = Array<number>(24).fill(0);
    const outAnsByHour = Array<number>(24).fill(0);
    type Rep = { userId: string; name: string; total: number; outgoing: number; incoming: number; missed: number; answered: number; unanswered: number; outAnswered: number; talk: number; withRecording: number; leads: Set<number>; hours: Set<string> };
    const reps = new Map<string, Rep>();
    let outAnswered = 0;

    for (let d = r.from; d <= r.to; d = addDays(d, 1)) byDay.set(d, { total: 0, answered: 0, missed: 0, unanswered: 0 });

    for (const c of rows) {
      const answered = c.dur > 0 && c.direction !== 'missed';
      const unanswered = c.direction === 'outbound' && c.dur === 0;
      kpi.total++;
      if (c.direction === 'outbound') kpi.outgoing++;
      else if (c.direction === 'inbound') kpi.incoming++;
      else kpi.missed++;
      if (answered) {
        kpi.answered++;
        kpi.totalDuration += c.dur;
        if (c.hasRec) kpi.withRecording++;
        else kpi.withoutRecording++;
        if (c.direction === 'outbound') outAnswered++;
      }
      if (unanswered) kpi.unanswered++;
      if (c.leadId == null) kpi.unmatched++;
      const digits = c.phone.replace(/\D/g, '');
      if (digits) numbers.add(digits.slice(-9));

      const t = local(c.at);
      const day = byDay.get(t.day);
      if (day) {
        day.total++;
        if (answered) day.answered++;
        if (c.direction === 'missed') day.missed++;
        if (unanswered) day.unanswered++;
      }
      heat[t.weekday][t.hour]++;
      byHour[t.hour]++;
      if (c.direction === 'outbound') {
        outByHour[t.hour]++;
        if (c.dur > 0) outAnsByHour[t.hour]++;
      }

      let rep = reps.get(c.userId);
      if (!rep) {
        rep = { userId: c.userId, name: c.repName, total: 0, outgoing: 0, incoming: 0, missed: 0, answered: 0, unanswered: 0, outAnswered: 0, talk: 0, withRecording: 0, leads: new Set(), hours: new Set() };
        reps.set(c.userId, rep);
      }
      rep.total++;
      if (c.direction === 'outbound') rep.outgoing++;
      else if (c.direction === 'inbound') rep.incoming++;
      else rep.missed++;
      if (answered) {
        rep.answered++;
        if (c.direction === 'outbound') rep.outAnswered++;
        rep.talk += c.dur;
        if (c.hasRec) rep.withRecording++;
        if (c.leadId != null) rep.leads.add(c.leadId);
      }
      if (unanswered) rep.unanswered++;
      rep.hours.add(`${t.day} ${t.hour}`);
    }
    kpi.uniqueNumbers = numbers.size;
    kpi.avgDuration = kpi.answered ? Math.round(kpi.totalDuration / kpi.answered) : 0;
    kpi.answerRate = kpi.outgoing ? Math.round((outAnswered / kpi.outgoing) * 1000) / 10 : 0;
    kpi.bookings = [...bookings.values()].reduce((a, b) => a + b, 0);

    const funnelOf = (userId: string) => {
      const f = funnel.get(userId) ?? { received: 0, booked: 0, examined: 0, plans: 0 };
      return { leadsReceived: f.received, leadsBooked: f.booked, leadsExamined: f.examined, leadsPlanStarted: f.plans, examToPlan: f.examined ? Math.round((f.plans / f.examined) * 1000) / 10 : 0 };
    };
    const setters = [...reps.values()].map((p) => {
      const booked = bookings.get(p.userId) ?? 0;
      return {
        userId: p.userId,
        name: p.name,
        total: p.total,
        outgoing: p.outgoing,
        incoming: p.incoming,
        missed: p.missed,
        answered: p.answered,
        unanswered: p.unanswered,
        talkSeconds: p.talk,
        avgDuration: p.answered ? Math.round(p.talk / p.answered) : 0,
        answerRate: p.outgoing ? Math.round((p.outAnswered / p.outgoing) * 1000) / 10 : 0,
        uniqueLeads: p.leads.size,
        callsPerActiveHour: p.hours.size ? Math.round((p.total / p.hours.size) * 10) / 10 : 0,
        bookings: booked,
        conversion: p.leads.size ? Math.round((booked / p.leads.size) * 1000) / 10 : 0,
        recordingCoverage: p.answered ? Math.round((p.withRecording / p.answered) * 1000) / 10 : 0,
        ...funnelOf(p.userId),
      };
    });
    // reps who booked, received or examined leads without a synced call in the period still show
    for (const userId of new Set([...bookings.keys(), ...funnel.keys()])) {
      if (reps.has(userId)) continue;
      const [u] = await this.ds.query('SELECT name FROM users WHERE id = ?', [userId]);
      setters.push({ userId, name: u?.name ?? '—', total: 0, outgoing: 0, incoming: 0, missed: 0, answered: 0, unanswered: 0, talkSeconds: 0, avgDuration: 0, answerRate: 0, uniqueLeads: 0, callsPerActiveHour: 0, bookings: bookings.get(userId) ?? 0, conversion: 0, recordingCoverage: 0, ...funnelOf(userId) });
    }
    setters.sort((a, b) => b.total - a.total);

    // answer rate of outgoing calls by hour; the best hour needs enough calls to mean anything
    const hourly = outByHour.map((n, hour) => ({ hour, outgoing: n, answered: outAnsByHour[hour], answerRate: n ? Math.round((outAnsByHour[hour] / n) * 1000) / 10 : 0 }));
    const best = hourly.filter((h) => h.outgoing >= BEST_HOUR_MIN_CALLS).sort((a, b) => b.answerRate - a.answerRate || b.outgoing - a.outgoing)[0] ?? null;

    return {
      from: r.from,
      to: r.to,
      truncated,
      kpi,
      byDay: [...byDay.entries()].map(([day, v]) => ({ day, ...v })),
      byHour,
      hourly,
      bestHour: best ? { hour: best.hour, answerRate: best.answerRate, outgoing: best.outgoing, minCalls: BEST_HOUR_MIN_CALLS } : null,
      heatmap: heat,
      byDirection: { outbound: kpi.outgoing, inbound: kpi.incoming, missed: kpi.missed },
      setters,
      definitions: KPI_DEFINITIONS,
    };
  }

  /**
   * Per rep, distinct leads: received in the period (lead_handovers to the rep), booked by the rep in the period,
   * examined (rep's booking marked examined with its visit in the period) and, of those examined, the ones whose plan
   * started (fin_cases.plan_started, any date). Same company/team/rep scope; campaign and doctor filters apply via the lead.
   */
  private async funnel(user: TenantPrincipal, q: AnalyticsQuery, companyId: string, start: Date, end: Date) {
    const scoped = (userCol: string) => {
      const where: string[] = [liveUserId(userCol)];
      const params: unknown[] = [];
      if (!hasPermission(user, 'scope.all_teams')) {
        if (user.team_id == null) where.push('1 = 0');
        else { where.push('cm.team_id = ?'); params.push(user.team_id); }
      }
      if (q.repId) { where.push(`${userCol} = ?`); params.push(String(q.repId)); }
      const campaignId = Number(q.campaignId);
      if (Number.isInteger(campaignId) && campaignId > 0) { where.push('l.campaign_id = ?'); params.push(campaignId); }
      const doctorId = Number(q.doctorId);
      if (Number.isInteger(doctorId) && doctorId > 0) { where.push('COALESCE(l.doctor_id, camp.doctor_id) = ?'); params.push(doctorId); }
      return { sql: where.map((w) => ` AND ${w}`).join(''), params };
    };
    const leadJoin = (alias: string) =>
      `JOIN leads l ON l.company_id = ${alias}.company_id AND l.id = ${alias}.lead_id
       LEFT JOIN campaigns camp ON camp.company_id = l.company_id AND camp.id = l.campaign_id`;

    const h = scoped('h.to_user_id');
    const received: any[] = await this.ds.query(
      `SELECT h.to_user_id AS userId, COUNT(DISTINCT h.lead_id) AS n FROM lead_handovers h
         JOIN company_memberships cm ON cm.company_id = h.company_id AND cm.user_id = h.to_user_id
         ${leadJoin('h')}
        WHERE h.company_id = ? AND h.to_user_id IS NOT NULL AND h.created_at >= ? AND h.created_at < ?${h.sql}
        GROUP BY h.to_user_id`,
      [companyId, start, end, ...h.params],
    );
    const b = scoped('b.booked_by_user_id');
    const booked: any[] = await this.ds.query(
      `SELECT b.booked_by_user_id AS userId, COUNT(DISTINCT b.lead_id) AS n FROM bookings b
         JOIN company_memberships cm ON cm.company_id = b.company_id AND cm.user_id = b.booked_by_user_id
         ${leadJoin('b')}
        WHERE b.company_id = ? AND b.created_at >= ? AND b.created_at < ?${b.sql}
        GROUP BY b.booked_by_user_id`,
      [companyId, start, end, ...b.params],
    );
    const examined: any[] = await this.ds.query(
      `SELECT b.booked_by_user_id AS userId, COUNT(DISTINCT b.lead_id) AS n,
              COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM fin_cases f JOIN bookings b2 ON b2.company_id = f.company_id AND b2.id = f.booking_id
                                               WHERE f.company_id = b.company_id AND b2.lead_id = b.lead_id AND f.plan_started = 1) THEN b.lead_id END) AS plans
         FROM bookings b
         JOIN company_memberships cm ON cm.company_id = b.company_id AND cm.user_id = b.booked_by_user_id
         ${leadJoin('b')}
        WHERE b.company_id = ? AND b.status = 'examined' AND b.scheduled_for >= ? AND b.scheduled_for < ?${b.sql}
        GROUP BY b.booked_by_user_id`,
      [companyId, start, end, ...b.params],
    );
    const out = new Map<string, { received: number; booked: number; examined: number; plans: number }>();
    const at = (userId: unknown) => {
      const k = String(userId);
      let v = out.get(k);
      if (!v) { v = { received: 0, booked: 0, examined: 0, plans: 0 }; out.set(k, v); }
      return v;
    };
    for (const x of received) at(x.userId).received = Number(x.n) || 0;
    for (const x of booked) at(x.userId).booked = Number(x.n) || 0;
    for (const x of examined) { const v = at(x.userId); v.examined = Number(x.n) || 0; v.plans = Number(x.plans) || 0; }
    return out;
  }

  /** One CSV line per rep for the same filters. */
  async exportCsv(user: TenantPrincipal, q: AnalyticsQuery) {
    const a = await this.analytics(user, q);
    const head = ['الموظف', 'كل المكالمات', 'صادرة', 'واردة', 'فائتة', 'مُجابة', 'دون رد', 'مدة المكالمات (ثانية)', 'متوسط المدة (ثانية)', 'نسبة الرد %', 'ليدز تحدّث معها', 'حجوزات', 'التحويل %', 'تغطية التسجيل %', 'الليدز المستلمة', 'الليدز التي حجزت', 'الليدز التي حضرت الكشف', 'الليدز التي بدأت الخطة العلاجية', 'نسبة التحويل من الكشف إلى الخطة العلاجية %'];
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = a.setters.map((s) => [s.name, s.total, s.outgoing, s.incoming, s.missed, s.answered, s.unanswered, s.talkSeconds, s.avgDuration, s.answerRate, s.uniqueLeads, s.bookings, s.conversion, s.recordingCoverage, s.leadsReceived, s.leadsBooked, s.leadsExamined, s.leadsPlanStarted, s.examToPlan].map(esc).join(','));
    return { csv: '﻿' + [head.join(','), ...lines].join('\n'), name: `call-analytics-${a.from}-${a.to}.csv` };
  }

  // ───────────────────────── device health ─────────────────────────

  /** A rep's phone reports its state (POST /api/mobile/device-status); the latest report replaces the previous one. */
  async report(companyId: string, userId: string, body: Record<string, unknown>) {
    const str = (k: string, max: number) => (typeof body?.[k] === 'string' ? (body[k] as string).slice(0, max) : null);
    const int = (k: string) => (Number.isFinite(Number(body?.[k])) ? Math.max(0, Math.trunc(Number(body[k]))) : null);
    const bool = (k: string) => (body?.[k] === true ? 1 : 0);
    const support = str('recordingSupport', 30);
    const allowed = ['fullySupported', 'partiallySupported', 'manualSelectionRequired', 'unsupported'];
    await this.ds.query(
      `INSERT INTO device_status (company_id, user_id, app_version, android_sdk, manufacturer, model, call_log_permission, audio_permission, notification_permission, recording_support, pending_recordings, last_sync_at, last_sync_error, battery_restricted, background_sync_at, reported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE app_version = VALUES(app_version), android_sdk = VALUES(android_sdk), manufacturer = VALUES(manufacturer), model = VALUES(model),
         call_log_permission = VALUES(call_log_permission), audio_permission = VALUES(audio_permission), notification_permission = VALUES(notification_permission),
         recording_support = VALUES(recording_support), pending_recordings = VALUES(pending_recordings), last_sync_at = VALUES(last_sync_at),
         last_sync_error = VALUES(last_sync_error), battery_restricted = VALUES(battery_restricted), background_sync_at = VALUES(background_sync_at), reported_at = CURRENT_TIMESTAMP(3)`,
      [companyId, userId, str('appVersion', 30), int('androidSdk'), str('manufacturer', 60), str('model', 80), bool('callLogPermission'), bool('audioPermission'), bool('notificationPermission'),
        support && allowed.includes(support) ? support : null, Math.min(int('pendingRecordings') ?? 0, 100000), int('lastSyncAt'), str('lastSyncError', 255),
        // an older build sends neither: unknown, not "restricted"
        typeof body?.batteryRestricted === 'boolean' ? (body.batteryRestricted ? 1 : 0) : null, int('backgroundSyncAt')],
    );
    return { ok: true };
  }

  /** Every active rep with their phone's last report and a state that is never green without a report. */
  async devices(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    const where = ["cm.company_id = ?", "cm.role = 'sales'", "cm.status = 'active'", liveUser('u')];
    const params: unknown[] = [companyId];
    if (!hasPermission(user, 'scope.all_teams')) {
      if (user.team_id == null) where.push('1 = 0');
      else { where.push('cm.team_id = ?'); params.push(user.team_id); }
    }
    const rows: any[] = await this.ds.query(
      `SELECT cm.user_id AS userId, u.name, d.app_version AS appVersion, d.android_sdk AS androidSdk, d.manufacturer, d.model,
              d.call_log_permission AS callLog, d.audio_permission AS audio, d.notification_permission AS notifications,
              d.recording_support AS recordingSupport, d.pending_recordings AS pendingRecordings, d.last_sync_at AS lastSyncAt,
              d.last_sync_error AS lastSyncError, d.reported_at AS reportedAt, d.battery_restricted AS batteryRestricted, d.background_sync_at AS backgroundSyncAt,
              (SELECT MAX(e.created_at) FROM call_log_entries e WHERE e.company_id = cm.company_id AND e.user_id = cm.user_id) AS lastCallSync
         FROM company_memberships cm
         JOIN users u ON u.id = cm.user_id
         LEFT JOIN device_status d ON d.company_id = cm.company_id AND d.user_id = cm.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY u.name`,
      params,
    );
    const now = Date.now();
    return rows.map((r) => {
      const reported = r.reportedAt ? new Date(r.reportedAt).getTime() : null;
      let state: string;
      if (!reported) state = 'NO_REPORT';
      else if (now - reported > 3 * 86400000) state = 'INACTIVE';
      else if (r.androidSdk != null && Number(r.androidSdk) < 26) state = 'UNSUPPORTED';
      else if (!Number(r.callLog)) state = 'PERMISSION_REQUIRED';
      else if (Number(r.batteryRestricted) === 1) state = 'BATTERY_RESTRICTED';
      else if (r.lastSyncError) state = 'SYNC_FAILED';
      else if (Number(r.pendingRecordings) > 0) state = 'SYNC_PENDING';
      else if (r.recordingSupport !== 'fullySupported') state = 'RECORDING_ACCESS_UNAVAILABLE';
      else state = 'READY';
      return {
        userId: r.userId,
        name: r.name,
        state,
        appVersion: r.appVersion,
        androidSdk: r.androidSdk == null ? null : Number(r.androidSdk),
        device: [r.manufacturer, r.model].filter(Boolean).join(' ') || null,
        callLogPermission: reported ? !!Number(r.callLog) : null,
        audioPermission: reported ? !!Number(r.audio) : null,
        notificationPermission: reported ? !!Number(r.notifications) : null,
        recordingSupport: r.recordingSupport ?? null,
        pendingRecordings: Number(r.pendingRecordings ?? 0),
        lastSyncAt: r.lastSyncAt == null ? null : Number(r.lastSyncAt),
        lastSyncError: r.lastSyncError ?? null,
        batteryRestricted: r.batteryRestricted == null ? null : !!Number(r.batteryRestricted),
        backgroundSyncAt: r.backgroundSyncAt == null ? null : Number(r.backgroundSyncAt),
        lastCallSync: r.lastCallSync ? new Date(r.lastCallSync).toISOString() : null,
        reportedAt: reported ? new Date(reported).toISOString() : null,
      };
    });
  }
}

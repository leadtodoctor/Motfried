import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, cairoMonthBounds, cairoDateTime, sqlStamp, toInstant } from '../../common/clock/cairo-clock';
import { AttendanceRecord, BadgeOverride, DailyStat, RepTarget, RepTargetHistory } from '../../domain/performance/performance.entities';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import {
  CLAIM_OPEN_KEY, DEFAULT_CLAIM_OPEN_HOUR, NO_WORK_REQUIRED,
} from '../../modules/mobile/claim/claim.constants';
import { isWeeklyOff, parseWeeklyOffDays, WEEKLY_OFF_KEY } from '../../modules/mobile/lifecycle/lifecycle';

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_DAILY_CALLS = 2000;
export const SECONDS_PER_DAY = 86400;
export const TARGET_MAX_CALLS = 1000;
export const TARGET_MAX_MINUTES = 24 * 60;
/** The window a rep is expected to clear a day's leads in, counted from when claiming opens. */
export const BADGE_WINDOW_MINUTES = 360;
export const EXHAUSTION_CHECKS = 5;
export const EXHAUSTION_MIN_GAP_MINUTES = 5;
export const EXHAUSTION_MAX_GAP_MINUTES = 30;

export type BadgeStatus = 'good' | 'bad' | 'exempt' | 'pending';
/** A rep's day as the app and the dashboard read it. */
export interface DailyBadge {
  status: BadgeStatus;
  reason: string | null;
  source?: string;
  callsTarget: number | null;
  minutesTarget: number | null;
  calls: number;
  minutes: number;
}

export const clampCount = (value: unknown, max: number) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), max);
};

/** null/'' clears; a whole number in range sets (0 clears too); undefined means unusable. */
export function parseTargetValue(value: unknown, max: number): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) return undefined;
  return n === 0 ? null : n;
}

export const permissionMinutes = (from?: string | null, to?: string | null) => {
  if (!from || !to) return 0;
  const [fh, fm] = from.split(':').map(Number);
  const [th, tm] = to.split(':').map(Number);
  return Math.max(0, th * 60 + tm - (fh * 60 + fm));
};

const describeTarget = (t: { callsTarget: number | null; minutesTarget: number | null }) =>
  [t.callsTarget != null ? `${t.callsTarget} مكالمة` : null, t.minutesTarget != null ? `${t.minutesTarget} دقيقة` : null].filter(Boolean).join(' و');

/** Every timestamped thing a rep can do that the server sees: one list shared by the day view and the month summary. */
const ACTIVITY_SOURCES: [string, string, string][] = [
  ['call_results', 'user_id', 'created_at'],
  ['bookings', 'booked_by_user_id', 'created_at'],
  ['bookings', 'reminder_owner_user_id', 'reminder_call_at'],
  ['reminders', 'user_id', 'created_at'],
  ['claim_attempts', 'user_id', 'created_at'],
  ['leads', 'owner_user_id', 'whatsapp_sent_at'],
];

@Injectable()
export class PerformanceService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async weeklyOffDays(companyId: string) {
    const row = await this.ds.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key: WEEKLY_OFF_KEY } });
    return parseWeeklyOffDays(row?.value);
  }

  async claimOpenHour(companyId: string) {
    const row = await this.ds.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key: CLAIM_OPEN_KEY } });
    const n = row?.value == null || String(row.value).trim() === '' ? NaN : Number(String(row.value).trim());
    return Number.isInteger(n) && n >= 0 && n <= 24 ? n : DEFAULT_CLAIM_OPEN_HOUR;
  }

  // ───────────────────────────── the phone's daily report ─────────────────────────────

  /**
   * Every count only ever grows as a day goes on, so a later report never lowers one: the app recomputes recent days from the
   * device call log, which reps clear by hand, and a blind overwrite turned real days into 0/0/0. The two work-window stamps
   * keep the earliest start and the latest end seen; ring timing is replaced only when the report carries it.
   */
  /**
   * The phone's figures for a day. Only calls with the company's leads count: app 1.0.106 on counts them itself and says
   * so (`leadsOnly`); within a day such a report only ever grows. An older build counts every call on the work line, so
   * its numbers are not taken: the day is worked out here from the calls it synced (stored only when they are a lead's),
   * and never over a day a newer build already reported.
   */
  async saveDailyStats(companyId: string, userId: string, body: Record<string, any>) {
    const { date } = body;
    if (!date || body.answeredCount == null || body.noAnswerCount == null || body.talkSeconds == null) {
      throw new BadRequestException('date, answeredCount, noAnswerCount, talkSeconds required');
    }
    if (typeof date !== 'string' || !ISO_DATE_RE.test(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    if (date > addDays(cairoDay(), 1)) throw new BadRequestException('date is in the future');
    const leadsOnly = body.leadsOnly === true;
    const f: Record<string, any> = leadsOnly ? body : await this.leadCallsDay(companyId, userId, date);
    const c = (v: unknown, max: number) => clampCount(v ?? 0, max);
    const ringSent = f.ringSecondsTotal != null || f.ringSampleCount != null ? 1 : 0;
    // a leads-only row grows with each leads-only report; a row from an older build is replaced by it; an older build
    // never touches a leads-only row (leads_only is assigned last, so every line above reads the stored value)
    const set = (col: string) =>
      leadsOnly ? `${col} = IF(leads_only = 1, GREATEST(${col}, VALUES(${col})), VALUES(${col}))` : `${col} = IF(leads_only = 1, ${col}, VALUES(${col}))`;
    const ring = (col: string) =>
      leadsOnly ? `${col} = IF(${ringSent} OR leads_only = 0, VALUES(${col}), ${col})` : `${col} = IF(leads_only = 1, ${col}, VALUES(${col}))`;
    const startAt = leadsOnly
      ? 'work_start_at = IF(leads_only = 1, LEAST(COALESCE(work_start_at, VALUES(work_start_at)), COALESCE(VALUES(work_start_at), work_start_at)), VALUES(work_start_at))'
      : 'work_start_at = IF(leads_only = 1, work_start_at, VALUES(work_start_at))';
    const endAt = leadsOnly
      ? 'work_end_at = IF(leads_only = 1, GREATEST(COALESCE(work_end_at, VALUES(work_end_at)), COALESCE(VALUES(work_end_at), work_end_at)), VALUES(work_end_at))'
      : 'work_end_at = IF(leads_only = 1, work_end_at, VALUES(work_end_at))';
    const counts = ['answered_count', 'no_answer_count', 'talk_seconds', 'active_work_seconds', 'incoming_count', 'outgoing_count', 'missed_count', 'incoming_talk_seconds', 'line_seconds', 'ring_all_seconds', 'outgoing_line_seconds', 'incoming_line_seconds'];
    await this.ds.query(
      `INSERT INTO daily_stats (company_id, user_id, stat_date, answered_count, no_answer_count, talk_seconds, active_work_seconds, work_start_at, work_end_at,
         incoming_count, outgoing_count, missed_count, incoming_talk_seconds, ring_seconds_total, ring_sample_count,
         line_seconds, ring_all_seconds, outgoing_line_seconds, incoming_line_seconds, leads_only)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         ${[...counts.map(set), startAt, endAt, ring('ring_seconds_total'), ring('ring_sample_count')].join(',\n         ')},
         leads_only = GREATEST(leads_only, VALUES(leads_only)),
         updated_at = CURRENT_TIMESTAMP(3)`,
      [
        companyId, userId, date, c(f.answeredCount, MAX_DAILY_CALLS), c(f.noAnswerCount, MAX_DAILY_CALLS), c(f.talkSeconds, SECONDS_PER_DAY), c(f.activeWorkSeconds, SECONDS_PER_DAY),
        typeof f.workStartAt === 'string' ? f.workStartAt.slice(0, 40) : null, typeof f.workEndAt === 'string' ? f.workEndAt.slice(0, 40) : null,
        c(f.incomingCount, MAX_DAILY_CALLS), c(f.outgoingCount, MAX_DAILY_CALLS), c(f.missedCount, MAX_DAILY_CALLS), c(f.incomingTalkSeconds, SECONDS_PER_DAY),
        c(f.ringSecondsTotal, SECONDS_PER_DAY), c(f.ringSampleCount, MAX_DAILY_CALLS),
        c(f.lineSeconds, SECONDS_PER_DAY), c(f.ringAllSeconds, SECONDS_PER_DAY), c(f.outgoingLineSeconds, SECONDS_PER_DAY), c(f.incomingLineSeconds, SECONDS_PER_DAY),
        leadsOnly ? 1 : 0,
      ],
    );
    return { ok: true };
  }

  /**
   * A Cairo day's figures, in the shape the phone reports them, from this rep's synced calls with leads. What the phone
   * alone knows (when each call really ended, so its ring) is unknown here: a call ends when its talk ends.
   */
  async leadCallsDay(companyId: string, userId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const rows: { direction: string; at: number; dur: number }[] = (
      await this.ds.query(
        `SELECT direction, occurred_at AS at, duration_seconds AS dur FROM call_log_entries
          WHERE company_id = ? AND user_id = ? AND lead_id IS NOT NULL AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at, id`,
        [companyId, userId, start.getTime(), end.getTime()],
      )
    ).map((r: any) => ({ direction: String(r.direction), at: Number(r.at), dur: Number(r.dur) || 0 }));
    return dayFiguresOf(rows);
  }

  /** Calls and minutes the phone reported for a day. A missed call stays in the log and out of every "calls" total. */
  async dailyProgress(companyId: string, userId: string, date: string) {
    const row = await this.ds.getRepository(DailyStat).findOne({ where: { company_id: companyId, user_id: userId, stat_date: date } });
    return { calls: row ? Math.max(0, row.answered_count + row.no_answer_count - (row.missed_count ?? 0)) : 0, minutes: row ? Math.floor(row.talk_seconds / 60) : 0 };
  }

  /** Bookings this rep recorded on a Cairo day (taken, not visited). */
  async bookingsMade(companyId: string, userId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const [row] = await this.ds.query('SELECT COUNT(*) AS c FROM bookings WHERE company_id = ? AND booked_by_user_id = ? AND created_at >= ? AND created_at < ?', [companyId, userId, start, end]);
    return Number(row.c);
  }

  // ───────────────────────────── targets ─────────────────────────────

  /** The target in force on a day (the latest set on or before it), the standing one without a day, or null. */
  async targetOf(companyId: string, userId: string, date: string | null = null) {
    const standing = async () => {
      const t = await this.ds.getRepository(RepTarget).findOne({ where: { company_id: companyId, user_id: userId } });
      return t ? { callsTarget: t.calls_target, minutesTarget: t.minutes_target } : null;
    };
    let row: { callsTarget: number | null; minutesTarget: number | null } | null;
    if (date) {
      const h = await this.ds.getRepository(RepTargetHistory).createQueryBuilder('h')
        .where('h.company_id = :c AND h.user_id = :u AND h.effective_from <= :d', { c: companyId, u: userId, d: date })
        .orderBy('h.effective_from', 'DESC').addOrderBy('h.id', 'DESC').getOne();
      row = h ? { callsTarget: h.calls_target, minutesTarget: h.minutes_target } : await standing();
    } else row = await standing();
    return !row || (row.callsTarget == null && row.minutesTarget == null) ? null : row;
  }

  async setTarget(companyId: string, userId: string, calls: number | null, minutes: number | null, byUserId: string | null) {
    await this.ds.transaction(async (em) => {
      await em.query(
        `INSERT INTO rep_targets (company_id, user_id, calls_target, minutes_target, updated_by) VALUES (?,?,?,?,?)
         ON DUPLICATE KEY UPDATE calls_target = VALUES(calls_target), minutes_target = VALUES(minutes_target), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP(3)`,
        [companyId, userId, calls, minutes, byUserId],
      );
      const today = cairoDay();
      await em.getRepository(RepTargetHistory).delete({ company_id: companyId, user_id: userId, effective_from: today });
      await em.getRepository(RepTargetHistory).insert({ company_id: companyId, user_id: userId, calls_target: calls, minutes_target: minutes, effective_from: today, set_by: byUserId });
    });
  }

  // ───────────────────────────── presence ─────────────────────────────

  /** Every timestamped action of reps between two instants (optionally of one rep), including the phone report's own stamps. */
  async activity(companyId: string, start: Date, end: Date, userId?: string): Promise<{ uid: string; at: Date }[]> {
    const out: { uid: string; at: Date }[] = [];
    const extra = (col: string) => (userId ? ` AND ${col} = ?` : '');
    const parts = ACTIVITY_SOURCES.map(([t, u, a]) => `SELECT ${u} AS uid, ${a} AS at FROM ${t} WHERE company_id = ? AND ${u} IS NOT NULL AND ${a} >= ? AND ${a} < ?${extra(u)}`);
    const params = ACTIVITY_SOURCES.flatMap(() => [companyId, start, end, ...(userId ? [userId] : [])]);
    for (const r of await this.ds.query(parts.join(' UNION ALL '), params)) out.push({ uid: r.uid, at: new Date(r.at) });
    // synced call log: only calls matched to a lead (the log also holds personal calls); occurred_at is epoch milliseconds
    for (const r of await this.ds.query(
      `SELECT user_id AS uid, occurred_at FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND occurred_at >= ? AND occurred_at < ?${extra('user_id')}`,
      [companyId, start.getTime(), end.getTime(), ...(userId ? [userId] : [])],
    )) out.push({ uid: r.uid, at: new Date(Number(r.occurred_at)) });
    return out;
  }

  /** Days (stat_date) on which the phone reported something real; a zero row (just opening the app) is not presence. */
  private async statRows(companyId: string, where: string, params: any[]) {
    return this.ds.getRepository(DailyStat).createQueryBuilder('s')
      .where(`s.company_id = :c AND ${where} AND s.answered_count + s.no_answer_count + s.outgoing_count + s.active_work_seconds > 0`, { c: companyId, ...params[0] })
      .getMany();
  }

  async hadActivityOn(companyId: string, userId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    if ((await this.activity(companyId, start, end, userId)).length) return true;
    return (await this.statRows(companyId, 's.user_id = :u AND s.stat_date = :d', [{ u: userId, d: date }])).length > 0;
  }

  /** Observed presence of a day, per rep: events, first and last stamp, folding in the phone's own work window. */
  async presenceOn(companyId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const map = new Map<string, { events: number; first: Date; last: Date }>();
    const add = (uid: string, at: Date | null) => {
      if (!at || Number.isNaN(at.getTime())) return;
      const e = map.get(uid);
      if (!e) map.set(uid, { events: 1, first: at, last: at });
      else { e.events++; if (at < e.first) e.first = at; if (at > e.last) e.last = at; }
    };
    for (const a of await this.activity(companyId, start, end)) add(a.uid, a.at);
    for (const s of await this.statRows(companyId, 's.stat_date = :d', [{ d: date }])) {
      add(s.user_id, s.work_start_at ? toInstant(s.work_start_at) : new Date(`${date}T00:00:00Z`));
      if (s.work_end_at) add(s.user_id, toInstant(s.work_end_at));
    }
    return map;
  }

  // ───────────────────────────── the badge ─────────────────────────────

  async attendanceException(companyId: string, userId: string, date: string) {
    const rec = await this.ds.getRepository(AttendanceRecord).findOne({ where: { company_id: companyId, user_id: userId, on_date: date } });
    if (!rec) return { exempt: false, reason: null as string | null, source: null as string | null };
    if (rec.kind === 'absent' || rec.kind === 'leave') return { exempt: true, reason: rec.kind === 'absent' ? 'غياب' : 'إجازة', source: 'attendance' };
    if (rec.kind === 'permission' && permissionMinutes(rec.from_time, rec.to_time) >= BADGE_WINDOW_MINUTES) return { exempt: true, reason: 'إذن يغطي يوم العمل كله', source: 'permission' };
    return { exempt: false, reason: null, source: null };
  }

  private async linkedDoctorIds(companyId: string, userId: string) {
    const rows = await this.ds.query(
      'SELECT ud.doctor_id AS id FROM user_doctors ud JOIN doctors d ON d.company_id = ud.company_id AND d.id = ud.doctor_id AND d.active = 1 WHERE ud.company_id = ? AND ud.user_id = ?',
      [companyId, userId],
    );
    return rows.map((r: any) => Number(r.id));
  }

  /** Why a short day carries no badge on account of "مفيش شغل", or null. Five presses prove it; one is enough when nothing arrived after it. */
  private async noWorkExemption(companyId: string, userId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const presses = await this.ds.query("SELECT created_at FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'no_work' AND created_at >= ? AND created_at < ? ORDER BY created_at", [companyId, userId, start, end]);
    if (!presses.length) return null;
    if (presses.length >= NO_WORK_REQUIRED) return `أكّد ${presses.length} مرات عدم وجود عمل، وتحقق النظام من عدم وجود ليدز أو متابعات`;
    const doctorIds = await this.linkedDoctorIds(companyId, userId);
    let arrived = 0;
    if (doctorIds.length) {
      const [row] = await this.ds.query(
        `SELECT COUNT(*) AS c FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id WHERE l.company_id = ? AND COALESCE(l.doctor_id, c.doctor_id) IN (${doctorIds.map(() => '?').join(',')}) AND l.created_at >= ? AND l.created_at < ?`,
        [companyId, ...doctorIds, new Date(presses[0].created_at), end],
      );
      arrived = Number(row.c);
    }
    return arrived === 0 ? `أكّد ${presses.length} ${presses.length === 1 ? 'مرة' : 'مرات'} عدم وجود عمل، ولم تصل ليدز بعدها حتى نهاية اليوم` : null;
  }

  /** Leads that landed on this rep that day and were not already a booked client's. */
  private async assignedOn(companyId: string, userId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const [row] = await this.ds.query(
      `SELECT COUNT(*) AS c FROM leads l WHERE l.company_id = ? AND l.owner_user_id = ? AND l.claimed_at >= ? AND l.claimed_at < ?
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status <> 'cancelled' AND b.created_at < l.claimed_at)
         AND (l.client_contact_at IS NULL OR l.client_contact_at < l.claimed_at)`,
      [companyId, userId, start, end],
    );
    return Number(row.c);
  }

  /** Whether the log proves the rep had nothing to claim: five "empty" claim attempts, each 5-30 minutes after the last, on a day they worked. */
  private async provedSupplyExhausted(companyId: string, userId: string, date: string, assigned: number) {
    const { start, end } = cairoDayRange(date);
    const rows = await this.ds.query("SELECT DISTINCT created_at FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'empty' AND created_at >= ? AND created_at < ? ORDER BY created_at", [companyId, userId, start, end]);
    if (rows.length < EXHAUSTION_CHECKS) return false;
    if (assigned === 0) {
      const worked = await this.ds.query("SELECT 1 FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'claimed' AND created_at >= ? AND created_at < ? LIMIT 1", [companyId, userId, start, end]);
      if (!worked.length) return false;
    }
    let run = 1;
    for (let i = 1; i < rows.length; i++) {
      const gap = (new Date(rows[i].created_at).getTime() - new Date(rows[i - 1].created_at).getTime()) / 60000;
      run = gap >= EXHAUSTION_MIN_GAP_MINUTES && gap <= EXHAUSTION_MAX_GAP_MINUTES ? run + 1 : 1;
      if (run >= EXHAUSTION_CHECKS) return true;
    }
    return false;
  }

  /**
   * One rep's one day. The admin's override wins; then recorded leave, the weekly day off and a missing target (all exempt);
   * a future day is pending; reaching the target (calls and minutes) is good at once; a day still in progress is pending;
   * a day with no sign of the rep is an absence (exempt); "no work" proof and exhausted supply exempt; anything else is bad.
   */
  async badge(companyId: string, userId: string, date: string, now: Date = new Date()): Promise<DailyBadge> {
    const target = await this.targetOf(companyId, userId, date);
    const progress = await this.dailyProgress(companyId, userId, date);
    const base = { callsTarget: target?.callsTarget ?? null, minutesTarget: target?.minutesTarget ?? null, calls: progress.calls, minutes: progress.minutes };

    const override = await this.ds.getRepository(BadgeOverride).findOne({ where: { company_id: companyId, user_id: userId, on_date: date } });
    if (override) return { status: override.status || 'exempt', reason: override.reason, source: 'override', ...base };
    const exception = await this.attendanceException(companyId, userId, date);
    if (exception.exempt) return { status: 'exempt', reason: exception.reason, source: exception.source!, ...base };
    if (isWeeklyOff(date, await this.weeklyOffDays(companyId))) return { status: 'exempt', reason: 'إجازة أسبوعية', source: 'weekly_off', ...base };
    if (!target) return { status: 'exempt', reason: 'لا يوجد هدف محدد للموظف؛ حدده من صفحة الحضور', source: 'config', ...base };

    const today = cairoDay(now);
    if (date > today) return { status: 'pending', reason: 'يوم لم يأتِ بعد', ...base };
    const reached = (target.callsTarget == null || progress.calls >= target.callsTarget) && (target.minutesTarget == null || progress.minutes >= target.minutesTarget);
    if (reached) return { status: 'good', reason: `وصل للهدف: ${describeTarget(target)}`, ...base };
    if (date === today) return { status: 'pending', reason: 'اليوم لم ينتهِ بعد', ...base };
    if (!(await this.hadActivityOn(companyId, userId, date))) return { status: 'exempt', reason: 'غائب، لا نشاط في هذا اليوم', source: 'attendance', ...base };

    const noWork = await this.noWorkExemption(companyId, userId, date);
    if (noWork) return { status: 'exempt', reason: noWork, source: 'no_work', ...base };
    const assigned = await this.assignedOn(companyId, userId, date);
    if (await this.provedSupplyExhausted(companyId, userId, date, assigned)) {
      return { status: 'exempt', reason: 'لم تكن الليدز كافية، وأكّد الموظف أنه كان يحاول', source: 'supply', ...base };
    }
    const got = [target.callsTarget != null ? `${progress.calls} مكالمة` : null, target.minutesTarget != null ? `${progress.minutes} دقيقة` : null].filter(Boolean);
    return { status: 'bad', reason: `الهدف ${describeTarget(target)} والمتحقق ${got.join(' و')}`, ...base };
  }

  /** Days of a Cairo month ('YYYY-MM') up to today. */
  monthDays(month: string, today = cairoDay()) {
    const days: string[] = [];
    for (let d = `${month}-01`; d.startsWith(month) && d <= today; d = addDays(d, 1)) days.push(d);
    return days;
  }

  monthRange(month: string) {
    const b = cairoMonthBounds(month);
    return { start: toInstant(b.startUtc)!, end: toInstant(b.endUtc)! };
  }

  /** Days the rep pressed "مفيش شغل" at least the required number of times. */
  async noWorkDays(companyId: string, userId: string, month: string) {
    const { start, end } = this.monthRange(month);
    const rows = await this.ds.query("SELECT created_at FROM claim_attempts WHERE company_id = ? AND user_id = ? AND result = 'no_work' AND created_at >= ? AND created_at < ?", [companyId, userId, start, end]);
    const perDay = new Map<string, number>();
    for (const r of rows) { const d = cairoDayOfStamp(new Date(r.created_at))!; perDay.set(d, (perDay.get(d) ?? 0) + 1); }
    return [...perDay.values()].filter((n) => n >= NO_WORK_REQUIRED).length;
  }

  /** The "مفيش شغل" presses of a day per rep, with their times. */
  async noWorkPresses(companyId: string, date: string) {
    const { start, end } = cairoDayRange(date);
    const rows = await this.ds.query("SELECT user_id AS uid, created_at FROM claim_attempts WHERE company_id = ? AND result = 'no_work' AND created_at >= ? AND created_at < ? ORDER BY created_at", [companyId, start, end]);
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.uid, [...(map.get(r.uid) ?? []), sqlStamp(new Date(r.created_at))]);
    return map;
  }
}
export { cairoDateTime };

/** Work stretches end after a pause longer than this between calls (as in the app). */
const SESSION_GAP_MS = 15 * 60 * 1000;

/**
 * The app's day figures (DeviceCalls.statsFor) over calls sorted by start, each ending when its talk ends: counts, talk,
 * on-line time with overlaps once, and work time with pauses of up to 15 minutes inside a stretch.
 */
export function dayFiguresOf(rows: { direction: string; at: number; dur: number }[]) {
  const f = {
    answeredCount: 0, noAnswerCount: 0, talkSeconds: 0, activeWorkSeconds: 0, incomingCount: 0, outgoingCount: 0, missedCount: 0,
    incomingTalkSeconds: 0, lineSeconds: 0, ringAllSeconds: 0, outgoingLineSeconds: 0, incomingLineSeconds: 0,
    workStartAt: undefined as string | undefined, workEndAt: undefined as string | undefined,
  };
  if (!rows.length) return f;
  const sorted = [...rows].sort((a, b) => a.at - b.at);
  const ends = sorted.map((r) => r.at + r.dur * 1000);
  let stretchStart = sorted[0].at, stretchEnd = ends[0], lineStart = stretchStart, lineEnd = stretchEnd;
  for (let i = 1; i < sorted.length; i++) {
    const t = sorted[i].at, e = ends[i];
    if (t - stretchEnd > SESSION_GAP_MS) { f.activeWorkSeconds += Math.floor((stretchEnd - stretchStart) / 1000); stretchStart = t; stretchEnd = e; }
    else if (e > stretchEnd) stretchEnd = e;
    if (t > lineEnd) { f.lineSeconds += Math.floor((lineEnd - lineStart) / 1000); lineStart = t; lineEnd = e; }
    else if (e > lineEnd) lineEnd = e;
  }
  f.activeWorkSeconds += Math.floor((stretchEnd - stretchStart) / 1000);
  f.lineSeconds += Math.floor((lineEnd - lineStart) / 1000);
  f.workStartAt = new Date(sorted[0].at).toISOString();
  f.workEndAt = new Date(Math.max(...ends)).toISOString();
  for (const r of sorted) {
    if (r.direction === 'outbound') {
      f.outgoingCount++;
      f.outgoingLineSeconds += r.dur;
      if (r.dur > 0) { f.answeredCount++; f.talkSeconds += r.dur; } else f.noAnswerCount++;
    } else if (r.direction === 'inbound') {
      f.incomingCount++;
      f.incomingLineSeconds += r.dur;
      f.talkSeconds += r.dur;
      f.incomingTalkSeconds += r.dur;
    } else f.missedCount++;
  }
  return f;
}

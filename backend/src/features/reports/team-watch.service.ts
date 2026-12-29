import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDateTime, cairoDay, cairoDayRange } from '../../common/clock/cairo-clock';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { CLAIM_CLOSE_KEY, CLAIM_OPEN_KEY, DEFAULT_CLAIM_CLOSE_HOUR, DEFAULT_CLAIM_OPEN_HOUR } from '../../modules/mobile/claim/claim.constants';
import { isWeeklyOff, parseWeeklyOffDays, previousWorkingDay, WEEKLY_OFF_KEY } from '../../modules/mobile/lifecycle/lifecycle';
import { PerformanceService } from '../performance/performance.service';
import { idOrNull, isoDateOrNull, reportScope, teamClause } from './scope';
import { liveUser } from '../../common/users/live-user';

/** A new lead must have its first call within this many working minutes of arriving. */
export const PICKUP_LIMIT_MINUTES = 120;
/** The longest period the page computes at once. */
export const TEAM_WATCH_MAX_DAYS = 31;
const LEADS_PER_WARNING = 25;

export const TEAM_WATCH_TYPES: Record<string, string> = {
  pickup_unclaimed: 'لم يُسحب خلال ساعتين',
  pickup_uncalled: 'سُحب ولم يُتصل به خلال ساعتين',
  day1_calls: 'مكالمتان في اليوم الأول',
  day2_calls: 'مكالمتان في اليوم الثاني',
  whatsapp: 'واتساب بعد يومين دون رد',
  close: 'الإغلاق بعد يوم من الواتساب',
  reminder_call: 'مكالمة التذكير قبل الموعد بيوم',
  reminder_message: 'رسالة يوم الموعد',
};
const NO_ANSWER = ['no_answer', 'unreachable'];

export interface TeamWatchQuery { from?: string; to?: string; doctorId?: string }

/** The Cairo days asked for: today when none are, never past today, and the latest TEAM_WATCH_MAX_DAYS of a longer period. */
export function watchPeriod(q: TeamWatchQuery, now: Date): { from: string; to: string } {
  const today = cairoDay(now);
  let to = isoDateOrNull(q.to) ?? today;
  if (to > today) to = today;
  let from = isoDateOrNull(q.from) ?? to;
  if (from > to) from = to;
  if (addDays(from, TEAM_WATCH_MAX_DAYS - 1) < to) from = addDays(to, -(TEAM_WATCH_MAX_DAYS - 1));
  return { from, to };
}

export type Blame =
  | { kind: 'rep'; ids: string[]; name: string; rank?: string | null; reason?: 'owner' | 'pool'; backups?: string[] }
  | { kind: 'account_manager'; ids: []; name: string | null; reason: 'no_link' | 'all_absent'; absent?: string[] };
export interface WLead { id: number; name: string; phone: string | null; bookingId?: number; arrivedAt?: string; claimedAt?: string | null; contactAt?: string | null; contactBy?: string | null; waitedMinutes?: number | null; callsToday?: number; attempts?: number; whatsappAt?: string | null; visitAt?: string }
export interface Warning { type: string; label: string; day: string; doctorId: number | null; doctorName: string | null; blame: Blame; count: number; leads: WLead[] }
export interface Lead { id: number; name: string; phone: string | null; status: string; created: Date; claimedAt: Date | null; ownerId: string | null; ownerName: string | null; whatsappAt: Date | null; doctorId: number | null; doctorName: string | null }
export interface Call { leadId: number; at: Date; userId: string | null; userName: string | null; outcome: string | null }

const RANK_AR: Record<string, string> = { primary: 'الأساسي', secondary: 'الاحتياطي الأول', tertiary: 'الاحتياطي الثاني' };
const stamp = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(',', '') : null);
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/**
 * رقابة الفريق: the original dashboard's team watch. For each working day of the period it checks the house rules and
 * names who broke each one: the first call within two working hours of a lead arriving, two calls on the first day and on
 * the second, a WhatsApp after two days with no answer, closing a day after that WhatsApp, the reminder call the day before
 * a visit and the message on its day. A lead nobody drew counts against the rep linked to its unit first in rank, or the
 * account's manager when no rep is linked or every linked rep was away. End-of-day rules wait for closing time.
 */
@Injectable()
export class TeamWatchService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly perf: PerformanceService) {}

  private async setting(companyId: string, key: string) {
    const [r] = await this.ds.query('SELECT value FROM spec_company_settings WHERE company_id = ? AND `key` = ? LIMIT 1', [companyId, key]);
    return r?.value as string | undefined;
  }
  private async hours(companyId: string) {
    const h = (v: string | undefined, f: number) => { const n = Number(String(v ?? '').trim()); return v != null && String(v).trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 24 ? n : f; };
    let open = h(await this.setting(companyId, CLAIM_OPEN_KEY), DEFAULT_CLAIM_OPEN_HOUR);
    let close = h(await this.setting(companyId, CLAIM_CLOSE_KEY), DEFAULT_CLAIM_CLOSE_HOUR);
    if (open >= close) { open = DEFAULT_CLAIM_OPEN_HOUR; close = DEFAULT_CLAIM_CLOSE_HOUR; }
    return { open, close };
  }

  async watch(user: TenantPrincipal, q: TeamWatchQuery) {
    const s = reportScope(user);
    const companyId = s.companyId;
    const now = new Date();
    const today = cairoDay(now);
    const { from, to } = watchPeriod(q, now);
    const doctorId = idOrNull(q.doctorId);
    const hours = await this.hours(companyId);
    const offDays = parseWeeklyOffDays(await this.setting(companyId, WEEKLY_OFF_KEY));
    const openAt = (day: string) => cairoDateTime(day, `${String(hours.open).padStart(2, '0')}:00`);
    const closeAt = (day: string) => (hours.close >= 24 ? cairoDayRange(day).end : cairoDateTime(day, `${String(hours.close).padStart(2, '0')}:00`));
    const nextWorking = (day: string) => { let d = addDays(day, 1); for (let i = 0; i < 7 && isWeeklyOff(d, offDays); i++) d = addDays(d, 1); return d; };

    // ── what the period needs: leads that arrived from two working days before it, their calls, the links, the bookings
    const loadFrom = previousWorkingDay(previousWorkingDay(from, offDays), offDays);
    const team = teamClause(s, 'd.team_id');
    const docWhere = doctorId ? ' AND d.id = ?' : '';
    const leadRows: any[] = await this.ds.query(
      `SELECT l.id, l.name, l.phone, l.status, l.created_at AS created, l.claimed_at AS claimedAt, l.owner_user_id AS ownerId, u.name AS ownerName,
              l.whatsapp_sent_at AS whatsappAt, d.id AS doctorId, d.name AS doctorName
       FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
       LEFT JOIN users u ON u.id = l.owner_user_id
       WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ?${docWhere}${team.sql}`,
      [companyId, cairoDayRange(loadFrom).start, cairoDayRange(to).end, ...(doctorId ? [doctorId] : []), ...team.params],
    );
    const leads: Lead[] = leadRows.map((r) => ({
      id: Number(r.id), name: r.name, phone: r.phone, status: r.status, created: new Date(r.created), claimedAt: r.claimedAt ? new Date(r.claimedAt) : null,
      ownerId: r.ownerId, ownerName: r.ownerName, whatsappAt: r.whatsappAt ? new Date(r.whatsappAt) : null,
      doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName ?? null,
    }));
    const calls = new Map<number, Call[]>();
    if (leads.length) {
      const ids = leads.map((l) => l.id);
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const rows: any[] = await this.ds.query(
          `SELECT cr.lead_id AS leadId, cr.created_at AS at, cr.user_id AS userId, u.name AS userName, cr.outcome FROM call_results cr LEFT JOIN users u ON u.id = cr.user_id
           WHERE cr.company_id = ? AND cr.kind = 'lead' AND cr.lead_id IN (${chunk.map(() => '?').join(',')}) ORDER BY cr.created_at, cr.id`,
          [companyId, ...chunk],
        );
        for (const r of rows) {
          const c = { leadId: Number(r.leadId), at: new Date(r.at), userId: r.userId, userName: r.userName, outcome: r.outcome };
          if (!calls.has(c.leadId)) calls.set(c.leadId, []);
          calls.get(c.leadId)!.push(c);
        }
      }
    }
    const linkRows: any[] = await this.ds.query(
      `SELECT ud.doctor_id AS doctorId, ud.user_id AS userId, ud.\`rank\` AS rnk, u.name FROM user_doctors ud
       JOIN company_memberships cm ON cm.company_id = ud.company_id AND cm.user_id = ud.user_id AND cm.status = 'active' AND cm.role = 'sales'
       JOIN users u ON u.id = ud.user_id WHERE ud.company_id = ? AND ${liveUser('u')}`,
      [companyId],
    );
    const order = ['primary', 'secondary', 'tertiary'];
    const links = new Map<number, { userId: string; rank: string; name: string }[]>();
    for (const r of linkRows) {
      const k = Number(r.doctorId);
      if (!links.has(k)) links.set(k, []);
      links.get(k)!.push({ userId: r.userId, rank: r.rnk, name: r.name });
    }
    for (const l of links.values()) l.sort((a, b) => order.indexOf(a.rank) - order.indexOf(b.rank));
    const absentCache = new Map<string, boolean>();
    const away = async (userId: string, day: string) => {
      const k = `${userId}|${day}`;
      if (!absentCache.has(k)) absentCache.set(k, !!(await this.perf.attendanceException(companyId, userId, day)).exempt);
      return absentCache.get(k)!;
    };

    /** Who a lead nobody holds counts against, on a day: the first linked rep who was in, else the account's manager. */
    const poolBlame = async (lead: Lead, day: string): Promise<Blame> => {
      const linked = lead.doctorId != null ? links.get(lead.doctorId) ?? [] : [];
      if (!linked.length) return { kind: 'account_manager', ids: [], name: null, reason: 'no_link' };
      const present = [];
      for (const r of linked) if (!(await away(r.userId, day))) present.push(r);
      if (!present.length) return { kind: 'account_manager', ids: [], name: null, reason: 'all_absent', absent: linked.map((r) => r.name) };
      return { kind: 'rep', ids: [present[0].userId], name: present[0].name, rank: RANK_AR[present[0].rank] ?? null, reason: 'pool', backups: present.slice(1).map((r) => r.name) };
    };
    const ownerBlame = (lead: Lead, fallbackUser?: { id: string | null; name: string | null }): Blame | null => {
      const id = lead.ownerId ?? fallbackUser?.id ?? null;
      const name = lead.ownerName ?? fallbackUser?.name ?? null;
      return id ? { kind: 'rep', ids: [id], name: name ?? '—', reason: 'owner' } : null;
    };

    // Working-minute arithmetic: when a lead "arrives" for the clock and when its two working hours run out.
    const effective = (t: Date) => {
      const day = cairoDay(t);
      if (isWeeklyOff(day, offDays) || t >= closeAt(day)) return openAt(nextWorking(day));
      return t < openAt(day) ? openAt(day) : t;
    };
    const deadline = (eff: Date) => {
      const day = cairoDay(eff);
      const left = closeAt(day).getTime() - eff.getTime();
      const need = PICKUP_LIMIT_MINUTES * 60000;
      return left >= need ? new Date(eff.getTime() + need) : new Date(openAt(nextWorking(day)).getTime() + (need - left));
    };
    const workingMinutes = (a: Date, b: Date) => {
      if (b <= a) return 0;
      let total = 0; let cur = a;
      for (let i = 0; i < 40 && cur < b; i++) {
        const day = cairoDay(cur);
        if (!isWeeklyOff(day, offDays)) {
          const st = cur < openAt(day) ? openAt(day) : cur;
          const en = b < closeAt(day) ? b : closeAt(day);
          if (en > st) total += en.getTime() - st.getTime();
        }
        cur = openAt(addDays(day, 1));
      }
      return Math.round(total / 60000);
    };

    // ── speed of the first call, per unit, for the leads that arrived in the period
    const inPeriod = leads.filter((l) => { const d = cairoDay(l.created); return d >= from && d <= to; });
    const speedMap = new Map<string, { doctorId: number | null; doctorName: string; leads: number; contacted: number; mins: number[]; withinLimit: number; waiting: number }>();
    const warnings: Warning[] = [];
    const group = new Map<string, Warning>();
    const add = (type: string, day: string, lead: Lead | { doctorId: number | null; doctorName: string | null }, blame: Blame, item: WLead) => {
      const who = blame.kind === 'rep' ? blame.ids.join(',') : `am:${blame.reason}`;
      const key = `${type}|${day}|${lead.doctorId}|${who}`;
      let w = group.get(key);
      if (!w) { w = { type, label: TEAM_WATCH_TYPES[type], day, doctorId: lead.doctorId, doctorName: lead.doctorName, blame, count: 0, leads: [] }; group.set(key, w); warnings.push(w); }
      w.count++;
      if (w.leads.length < LEADS_PER_WARNING) w.leads.push(item);
    };

    for (const l of inPeriod) {
      const key = String(l.doctorId ?? 'none');
      const row = speedMap.get(key) ?? { doctorId: l.doctorId, doctorName: l.doctorName ?? 'بدون وحدة', leads: 0, contacted: 0, mins: [], withinLimit: 0, waiting: 0 };
      speedMap.set(key, row);
      row.leads++;
      const eff = effective(l.created);
      const due = deadline(eff);
      const first = (calls.get(l.id) ?? [])[0] ?? null;
      const waited = first ? workingMinutes(eff, first.at) : workingMinutes(eff, now);
      if (first) { row.contacted++; row.mins.push(waited); if (first.at <= due) row.withinLimit++; } else row.waiting++;
      const late = first ? first.at > due : now > due;
      if (!late) continue;
      const day = cairoDay(due) > to ? to : cairoDay(eff) < from ? from : cairoDay(eff);
      const item: WLead = { id: l.id, name: l.name, phone: l.phone, arrivedAt: stamp(l.created)!, claimedAt: stamp(l.claimedAt), contactAt: stamp(first?.at), contactBy: first?.userName ?? null, waitedMinutes: waited };
      const claimedInTime = l.claimedAt && l.claimedAt <= due;
      if (claimedInTime && l.ownerId) add('pickup_uncalled', day, l, { kind: 'rep', ids: [l.ownerId], name: l.ownerName ?? '—', reason: 'owner' }, item);
      else add('pickup_unclaimed', day, l, await poolBlame(l, cairoDay(eff)), item);
    }

    // ── the day rules, one working day at a time
    const days: { day: string; weeklyOff: boolean; endOfDayPending: boolean }[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const off = isWeeklyOff(day, offDays);
      const pending = day === today && now < closeAt(day);
      days.push({ day, weeklyOff: off, endOfDayPending: pending });
      if (off) continue;
      const { start, end } = cairoDayRange(day);
      const callsOn = (id: number) => (calls.get(id) ?? []).filter((c) => c.at >= start && c.at < end);
      const answeredBy = (id: number, until: Date) => (calls.get(id) ?? []).some((c) => c.at < until && c.outcome && !NO_ANSWER.includes(c.outcome));
      const prev = previousWorkingDay(day, offDays);
      const prev2 = previousWorkingDay(prev, offDays);

      if (!pending) {
        // two calls on the day a lead arrived, while it has not answered
        for (const l of leads) {
          if (cairoDay(l.created) !== day || l.created >= closeAt(day)) continue;
          const on = callsOn(l.id);
          if (on.length >= 2 || answeredBy(l.id, end) || (l.created > new Date(closeAt(day).getTime() - 3600000) && on.length >= 1)) continue;
          if (on.length === 0) continue; // never called counts under the pickup rule
          const b = ownerBlame(l, { id: on[0].userId, name: on[0].userName });
          if (b) add('day1_calls', day, l, b, { id: l.id, name: l.name, phone: l.phone, callsToday: on.length });
        }
        // two calls on the second day, for those still unanswered
        for (const l of leads) {
          if (cairoDay(l.created) !== prev) continue;
          if ((calls.get(l.id) ?? []).length === 0 || answeredBy(l.id, end)) continue;
          const on = callsOn(l.id);
          if (on.length >= 2) continue;
          const b = ownerBlame(l) ?? (await poolBlame(l, day));
          add('day2_calls', day, l, b, { id: l.id, name: l.name, phone: l.phone, callsToday: on.length });
        }
        // a WhatsApp once two days have passed with no answer
        for (const l of leads) {
          if (cairoDay(l.created) !== prev2) continue;
          const tried = (calls.get(l.id) ?? []).filter((c) => c.at < end);
          if (!tried.length || answeredBy(l.id, end)) continue;
          if (l.whatsappAt && l.whatsappAt < end) continue;
          if (!['new', 'no_answer'].includes(l.status)) continue;
          const b = ownerBlame(l, { id: tried[tried.length - 1].userId, name: tried[tried.length - 1].userName });
          if (b) add('whatsapp', day, l, b, { id: l.id, name: l.name, phone: l.phone, attempts: tried.length });
        }
      }
      // close the lead a day after the WhatsApp if it still has not answered
      if (!pending) {
        const wa: any[] = await this.ds.query(
          `SELECT l.id, l.name, l.phone, l.status, l.owner_user_id AS ownerId, u.name AS ownerName, l.whatsapp_sent_at AS whatsappAt, d.id AS doctorId, d.name AS doctorName
           FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
           LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id) LEFT JOIN users u ON u.id = l.owner_user_id
           WHERE l.company_id = ? AND l.status = 'no_answer' AND l.whatsapp_sent_at >= ? AND l.whatsapp_sent_at < ?${docWhere}${team.sql} LIMIT 500`,
          [companyId, cairoDayRange(prev).start, cairoDayRange(prev).end, ...(doctorId ? [doctorId] : []), ...team.params],
        );
        for (const r of wa) {
          if (!r.ownerId) continue;
          const l = { doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName };
          add('close', day, l, { kind: 'rep', ids: [r.ownerId], name: r.ownerName ?? '—', reason: 'owner' }, { id: Number(r.id), name: r.name, phone: r.phone, whatsappAt: stamp(new Date(r.whatsappAt)) });
        }
      }

      // the reminder call the day before a visit, and the message on the visit's day
      const bookingSql = (extra: string) =>
        `SELECT b.id, b.scheduled_for AS at, b.reminder_call_at AS callAt, b.reminder_outcome AS outcome, b.reminder_message_at AS msgAt, b.reminder_owner_user_id AS ownerId,
                u.name AS ownerName, l.id AS leadId, COALESCE(b.case_name, l.name) AS name, l.phone, l.whatsapp_sent_at AS waAt, d.id AS doctorId, d.name AS doctorName
         FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
         JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
         LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id) LEFT JOIN users u ON u.id = b.reminder_owner_user_id
         WHERE b.company_id = ? AND b.scheduled_for >= ? AND b.scheduled_for < ? ${extra}${docWhere}${team.sql}`;
      if (!pending) {
        const vr = cairoDayRange(addDays(day, 1));
        const rows: any[] = await this.ds.query(bookingSql("AND b.status <> 'cancelled' AND b.created_at < ?"), [companyId, vr.start, vr.end, start, ...(doctorId ? [doctorId] : []), ...team.params]);
        for (const r of rows) {
          if (!r.ownerId) continue;
          const called = r.callAt && new Date(r.callAt) < end;
          if (called) continue;
          add('reminder_call', day, { doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName }, { kind: 'rep', ids: [r.ownerId], name: r.ownerName ?? '—', reason: 'owner' },
            { id: Number(r.leadId), bookingId: Number(r.id), name: r.name, phone: r.phone, visitAt: stamp(new Date(r.at))! });
        }
      }
      {
        const rows: any[] = await this.ds.query(bookingSql("AND b.status <> 'cancelled' AND b.reminder_outcome = 'reminder_confirmed'"), [companyId, start, end, ...(doctorId ? [doctorId] : []), ...team.params]);
        for (const r of rows) {
          const at = new Date(r.at);
          if (!r.ownerId || at > now) continue; // a message is late only once the visit's time has passed
          const sent = (r.msgAt && new Date(r.msgAt) < at) || (r.waAt && new Date(r.waAt) >= start && new Date(r.waAt) < at);
          if (sent) continue;
          add('reminder_message', day, { doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName }, { kind: 'rep', ids: [r.ownerId], name: r.ownerName ?? '—', reason: 'owner' },
            { id: Number(r.leadId), bookingId: Number(r.id), name: r.name, phone: r.phone, visitAt: stamp(at)! });
        }
      }
    }

    // ── the tally per person, with each rep's own calls in the period for scale
    const people = new Map<string, { key: string; kind: 'rep' | 'account_manager'; name: string | null; byType: Record<string, number>; total: number; calls: number }>();
    for (const w of warnings) {
      const keys = w.blame.kind === 'rep' ? w.blame.ids.map((id) => ({ key: `rep:${id}`, name: (w.blame as any).name })) : [{ key: `am:${w.blame.name || ''}`, name: w.blame.name }];
      for (const k of keys) {
        const p = people.get(k.key) ?? { key: k.key, kind: w.blame.kind, name: k.name, byType: {}, total: 0, calls: 0 };
        p.byType[w.type] = (p.byType[w.type] ?? 0) + w.count;
        p.total += w.count;
        people.set(k.key, p);
      }
    }
    // stopped staff get no row of their own (nor a place in the person filter)
    const blamed = [...people.values()].filter((p) => p.kind === 'rep').map((p) => p.key.slice(4));
    if (blamed.length) {
      const stopped: any[] = await this.ds.query(
        `SELECT u.id FROM users u WHERE u.id IN (${blamed.map(() => '?').join(',')}) AND NOT ${liveUser('u')}`, blamed,
      );
      for (const r of stopped) people.delete(`rep:${r.id}`);
    }
    const repIds = [...people.values()].filter((p) => p.kind === 'rep').map((p) => p.key.slice(4));
    if (repIds.length) {
      const rows: any[] = await this.ds.query(
        `SELECT user_id AS id, COUNT(*) AS n FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND occurred_at >= ? AND occurred_at < ? AND user_id IN (${repIds.map(() => '?').join(',')}) GROUP BY user_id`,
        [companyId, cairoDayRange(from).start.getTime(), cairoDayRange(to).end.getTime(), ...repIds],
      );
      for (const r of rows) { const p = people.get(`rep:${r.id}`); if (p) p.calls = Number(r.n) || 0; }
    }

    // ── visits still awaiting confirmation (no reminder outcome yet), with who holds each: today's still to come, and
    //    those whose time passed while still awaiting it (in the period, up to now); each with its story, calls and notes
    const pendFrom = from < today ? from : today;
    const pendRows: any[] = await this.ds.query(
      `SELECT b.id, b.status, b.scheduled_for AS at, b.created_at AS bookedAt, b.notes AS bookingNotes, b.reminder_call_at AS reminderAt, b.reminder_no_answer_count AS noAnswers,
              l.id AS leadId, l.name AS leadName, b.case_name AS caseName, l.phone, l.whatsapp_phone AS whatsappPhone, l.notes AS leadNotes, l.notes_at AS leadNotesAt,
              s.name AS serviceName, bu.name AS bookedByName,
              d.id AS doctorId, d.name AS doctorName, h.id AS holderId, h.name AS holderName, ${liveUser('h')} AS holderLive
       FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
       JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
       LEFT JOIN services s ON s.company_id = b.company_id AND s.id = b.service_id
       LEFT JOIN users bu ON bu.id = b.booked_by_user_id
       LEFT JOIN users h ON h.id = COALESCE(b.reminder_owner_user_id, l.owner_user_id)
       WHERE b.company_id = ? AND b.scheduled_for >= ? AND b.scheduled_for < ? AND b.status IN ('scheduled','no_show')
         AND (b.reminder_outcome IS NULL OR b.reminder_outcome NOT IN ('reminder_confirmed','reminder_rescheduled','reminder_no_answer'))${docWhere}${team.sql}
       ORDER BY b.scheduled_for, b.id LIMIT 2000`,
      [companyId, cairoDayRange(pendFrom).start, cairoDayRange(today).end, ...(doctorId ? [doctorId] : []), ...team.params],
    );
    const pendItems = pendRows.map((r) => {
      const at = new Date(r.at);
      const visitAt = stamp(at)!;
      const day = visitAt.slice(0, 10);
      // a visit typed with a day only (00:00) passes once its day is over
      const passed = visitAt.endsWith(' 00:00') ? cairoDayRange(day).end <= now : at <= now;
      return { r, at, visitAt, day, passed, bookingId: Number(r.id), leadId: Number(r.leadId) };
    });
    const shown = pendItems.filter((b) => (b.day === today && !b.passed) || (b.passed && b.day >= from && b.day <= to));
    // the phone's own calls, the booking's events and the reminder results, for the bookings shown
    const tries = new Map<number, { at: number; seconds: number; note: string | null; by: string | null }[]>();
    const story = new Map<number, { kind: string; detail: unknown; at: string | null; byName: string | null }[]>();
    for (let i = 0; i < shown.length; i += 500) {
      const chunk = shown.slice(i, i + 500);
      const leadIds = [...new Set(chunk.map((b) => b.leadId))];
      const rows: any[] = await this.ds.query(
        `SELECT e.lead_id AS leadId, e.occurred_at AS at, e.duration_seconds AS secs, e.note, u.name AS byName FROM call_log_entries e LEFT JOIN users u ON u.id = e.user_id
         WHERE e.company_id = ? AND e.direction = 'outbound' AND e.lead_id IN (${leadIds.map(() => '?').join(',')}) ORDER BY e.occurred_at`,
        [companyId, ...leadIds],
      );
      for (const r of rows) { const k = Number(r.leadId); if (!tries.has(k)) tries.set(k, []); tries.get(k)!.push({ at: Number(r.at), seconds: Number(r.secs) || 0, note: r.note || null, by: r.byName ?? null }); }
      const bIds = chunk.map((b) => b.bookingId);
      const ev: any[] = await this.ds.query(
        `SELECT e.booking_id AS bookingId, e.kind, e.detail, e.at, u.name AS byName FROM booking_events e LEFT JOIN users u ON u.id = e.by_user_id
         WHERE e.company_id = ? AND e.booking_id IN (${bIds.map(() => '?').join(',')}) ORDER BY e.id`,
        [companyId, ...bIds],
      );
      for (const e of ev) {
        let detail: unknown = null;
        try { detail = e.detail ? JSON.parse(e.detail) : null; } catch { detail = null; }
        const k = Number(e.bookingId);
        if (!story.has(k)) story.set(k, []);
        story.get(k)!.push({ kind: e.kind, detail, at: e.at ? new Date(e.at).toISOString() : null, byName: e.byName ?? null });
      }
    }
    const detailOf = (b: (typeof shown)[number]) => {
      const r = b.r;
      const until = b.passed ? b.at.getTime() : now.getTime();
      const calls = (tries.get(b.leadId) ?? []).filter((c) => c.at >= new Date(r.bookedAt).getTime() && c.at <= until);
      const last = calls[calls.length - 1];
      const caseName = String(r.caseName ?? '').trim();
      return {
        bookingId: b.bookingId, leadId: b.leadId, name: caseName || r.leadName, leadName: caseName && caseName !== r.leadName ? r.leadName : null,
        phone: r.phone, whatsappPhone: r.whatsappPhone || null, visitAt: b.visitAt, day: b.day, noShow: r.status === 'no_show',
        doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName ?? null, serviceName: r.serviceName ?? null, bookedByName: r.bookedByName ?? null,
        holderId: r.holderId ?? null, holderName: r.holderName ?? null, holderLive: !!Number(r.holderLive),
        calls: calls.length, answered: calls.filter((c) => c.seconds > 0).length, lastCallAt: last ? stamp(new Date(last.at)) : null, lastCallBy: last?.by ?? null,
        callLog: calls.map((c) => ({ at: stamp(new Date(c.at)), seconds: c.seconds, by: c.by, note: c.note })),
        reminderAt: stamp(r.reminderAt ? new Date(r.reminderAt) : null), noAnswers: Number(r.noAnswers) || 0,
        bookingNotes: r.bookingNotes || null, leadNotes: r.leadNotes || null, leadNotesAt: stamp(r.leadNotesAt ? new Date(r.leadNotesAt) : null),
        events: story.get(b.bookingId) ?? [],
      };
    };
    const pendingToday = { day: today, bookings: shown.filter((b) => b.day === today && !b.passed).map(detailOf) };
    const missedPending = shown.filter((b) => b.passed).map(detailOf).sort((a, b) => (a.visitAt < b.visitAt ? 1 : -1));

    const speedRows = [...speedMap.values()].map((r) => ({
      doctorId: r.doctorId, doctorName: r.doctorName, leads: r.leads, contacted: r.contacted,
      avgMinutes: r.mins.length ? Math.round(r.mins.reduce((a, b) => a + b, 0) / r.mins.length) : null, medianMinutes: median(r.mins),
      withinLimit: r.withinLimit, withinLimitPct: r.leads ? Math.round((r.withinLimit / r.leads) * 100) : 0, waiting: r.waiting,
    })).sort((a, b) => b.leads - a.leads);
    const allMins = [...speedMap.values()].flatMap((r) => r.mins);
    const tot = speedRows.reduce((a, r) => ({ leads: a.leads + r.leads, contacted: a.contacted + r.contacted, withinLimit: a.withinLimit + r.withinLimit, waiting: a.waiting + r.waiting }), { leads: 0, contacted: 0, withinLimit: 0, waiting: 0 });
    const rankOf = (w: Warning) => (w.blame.kind === 'account_manager' ? 0 : 1);
    warnings.sort((a, b) => (a.day === b.day ? rankOf(a) - rankOf(b) || b.count - a.count : a.day < b.day ? 1 : -1));
    return {
      from, to, hours, pickupLimitMinutes: PICKUP_LIMIT_MINUTES, maxDays: TEAM_WATCH_MAX_DAYS, days, types: TEAM_WATCH_TYPES,
      speed: {
        doctors: speedRows,
        total: { doctorId: null, doctorName: 'الإجمالي', ...tot, avgMinutes: allMins.length ? Math.round(allMins.reduce((a, b) => a + b, 0) / allMins.length) : null, medianMinutes: median(allMins), withinLimitPct: tot.leads ? Math.round((tot.withinLimit / tot.leads) * 100) : 0 },
      },
      people: [...people.values()].sort((a, b) => b.total - a.total),
      warnings,
      pendingToday,
      missedPending,
    };
  }
}

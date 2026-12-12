import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { companyTerms, outcomeLabelsOf } from '../../common/terms/company-wording';

/** One lead that arrived in a period, with what became of it (in any later day). */
export interface LeadFact {
  id: number;
  day: string;
  status: string;
  booked: boolean;
  examined: boolean;
  plan: boolean;
}

/** Counts of one stretch of days: leads that arrived, bookings made (from any lead), visits that ended examined. */
export interface Tally {
  leads: number;
  bookings: number;
  examined: number;
}

export type ExportKind = 'all' | 'examined' | 'plan';

/** Which leads a figure covers: one doctor's, one campaign's, both, or the whole company's (null = no limit). */
export interface MediaScope {
  doctorId: number | null;
  campaignId: number | null;
}

/** The SQL that limits leads `l` (joined to their campaign `c`) to a scope, and its arguments in order. */
const scopeSql = (s: MediaScope) => ({
  sql: `${s.doctorId ? ' AND COALESCE(l.doctor_id, c.doctor_id) = ?' : ''}${s.campaignId ? ' AND l.campaign_id = ?' : ''}`,
  args: [...(s.doctorId ? [s.doctorId] : []), ...(s.campaignId ? [s.campaignId] : [])] as unknown[],
});

/** The statuses that mean a call got through to the person (as on the campaign's results page). */
const REACHED_STATUSES = ['interested', 'very_interested', 'follow_up', 'not_interested', 'booked', 'examined', 'no_show', 'won'];

/** One campaign's results over a period: what became of the leads that arrived in it. */
export interface CampaignPerformance {
  id: number;
  name: string;
  active: boolean;
  /** Its one doctor's name; otherwise it covers every doctor (allDoctors) or doctorCount of them. */
  doctorName: string | null;
  allDoctors: boolean;
  doctorCount: number;
  service: string | null;
  sheets: number;
  form: boolean;
  firstLeadDay: string | null;
  lastLeadDay: string | null;
  leads: number;
  called: number;
  reached: number;
  calls: number;
  waiting: number;
  interested: number;
  notInterested: number;
  unreached: number;
  booked: number;
  examined: number;
  noShow: number;
  plans: number;
  rates: { reached: number; booked: number; examined: number; showUp: number; plans: number };
}

const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
const lastDayOfMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** The statuses that still count as "interested, not booked yet", "never reached", in the weekly report. */
const INTERESTED = ['very_interested', 'interested', 'follow_up'];
const UNREACHED = ['new', 'no_answer', 'unreachable'];
/** The order the dashboard lists statuses in (the old media dashboard's). */
export const MEDIA_STATUS_ORDER = ['new', 'no_answer', 'very_interested', 'interested', 'follow_up', 'not_interested', 'unreachable', 'booked', 'examined', 'no_show'];

/**
 * The media buyer's dashboard (the old LeadToDoctor "داشبورد الميديا"): per doctor, how many leads the ads brought, how
 * many bookings and visits came of them, the last week judged against the weeks before it, and a weekly report per
 * month. "Leads" are counted on the day they arrived; bookings on the day they were made and visits on the day they
 * happened, whichever lead they came from - so a day's row says what happened that day.
 */
@Injectable()
export class MediaService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** The company's doctors, with the day each one's first lead arrived (the earliest day the dashboard offers). */
  async doctors(companyId: string) {
    const rows = await this.ds.query(
      `SELECT d.id, d.name, d.active, f.firstAt
         FROM doctors d
         LEFT JOIN (SELECT COALESCE(l.doctor_id, c.doctor_id) AS doctorId, MIN(l.created_at) AS firstAt
                      FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
                     WHERE l.company_id = ? GROUP BY COALESCE(l.doctor_id, c.doctor_id)) f ON f.doctorId = d.id
        WHERE d.company_id = ?
        ORDER BY d.active DESC, d.name`,
      [companyId, companyId],
    );
    return rows.map((r: any) => ({ id: Number(r.id), name: r.name, active: !!Number(r.active), firstLeadDay: r.firstAt ? cairoDayOfStamp(r.firstAt) : null }));
  }

  private async doctorOf(companyId: string, raw: unknown): Promise<{ id: number; name: string } | null> {
    if (raw === undefined || raw === null || raw === '' || raw === 'all') return null;
    const id = Number(raw);
    if (!Number.isInteger(id) || id < 1) throw new BadRequestException('معرّف الطبيب غير صحيح');
    const [d] = await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    return { id: Number(d.id), name: d.name };
  }

  private async campaignOf(companyId: string, raw: unknown): Promise<{ id: number; name: string } | null> {
    if (raw === undefined || raw === null || raw === '' || raw === 'all') return null;
    const id = Number(raw);
    if (!Number.isInteger(id) || id < 1) throw new BadRequestException('معرّف الحملة غير صحيح');
    const [c] = await this.ds.query('SELECT id, name FROM campaigns WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!c) throw new NotFoundException('الحملة غير موجودة');
    return { id: Number(c.id), name: c.name };
  }

  /** The doctor and campaign a request asks for (each optional), checked to be the company's own. */
  private async scopeOf(companyId: string, q: { doctor_id?: unknown; campaign_id?: unknown }) {
    const doctor = await this.doctorOf(companyId, q.doctor_id);
    const campaign = await this.campaignOf(companyId, q.campaign_id);
    return { doctor, campaign, scope: { doctorId: doctor?.id ?? null, campaignId: campaign?.id ?? null } as MediaScope };
  }

  private async firstLeadDay(companyId: string, scope: MediaScope): Promise<string | null> {
    const w = scopeSql(scope);
    const [r] = await this.ds.query(
      `SELECT MIN(l.created_at) AS firstAt FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
        WHERE l.company_id = ?${w.sql}`,
      [companyId, ...w.args],
    );
    return r?.firstAt ? cairoDayOfStamp(r.firstAt) : null;
  }

  /** Leads that arrived in [from, to], each with its status now and whether it ever booked, was examined, started a plan. */
  private async leadFacts(companyId: string, scope: MediaScope, from: string, to: string): Promise<LeadFact[]> {
    const w = scopeSql(scope);
    const rows = await this.ds.query(
      `SELECT l.id, l.created_at AS at, l.status,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status <> 'cancelled') AS booked,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'examined') AS examined,
              EXISTS (SELECT 1 FROM fin_cases f JOIN bookings b ON b.company_id = f.company_id AND b.id = f.booking_id
                       WHERE f.company_id = l.company_id AND b.lead_id = l.id AND f.plan_started = 1) AS plan
         FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
        WHERE l.company_id = ?${w.sql} AND l.created_at >= ? AND l.created_at < ?`,
      [companyId, ...w.args, sqlStamp(cairoDayRange(from).start), sqlStamp(cairoDayRange(to).end)],
    );
    return rows.map((r: any) => ({
      id: Number(r.id),
      day: cairoDayOfStamp(r.at) as string,
      status: r.status,
      booked: !!Number(r.booked),
      examined: !!Number(r.examined),
      plan: !!Number(r.plan),
    }));
  }

  /** Per Cairo day in [from, to]: leads that arrived, bookings made, visits that ended examined (on the visit's day). */
  private async daily(companyId: string, scope: MediaScope, from: string, to: string): Promise<Map<string, Tally>> {
    const start = sqlStamp(cairoDayRange(from).start);
    const end = sqlStamp(cairoDayRange(to).end);
    const w = scopeSql(scope);
    const doc = w.sql;
    const args = (extra: unknown[] = []) => [companyId, ...w.args, start, end, ...extra];
    const join = 'JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id';
    const [leads, made, visits] = await Promise.all([
      this.ds.query(`SELECT l.created_at AS at FROM leads l ${join} WHERE l.company_id = ?${doc} AND l.created_at >= ? AND l.created_at < ?`, args()),
      this.ds.query(
        `SELECT b.created_at AS at FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${join}
          WHERE b.company_id = ?${doc} AND b.created_at >= ? AND b.created_at < ?`,
        args(),
      ),
      this.ds.query(
        `SELECT b.scheduled_for AS at FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${join}
          WHERE b.company_id = ?${doc} AND b.scheduled_for >= ? AND b.scheduled_for < ? AND b.status = 'examined'`,
        args(),
      ),
    ]);
    const out = new Map<string, Tally>();
    for (let d = from; d <= to; d = addDays(d, 1)) out.set(d, { leads: 0, bookings: 0, examined: 0 });
    const bump = (rows: any[], key: keyof Tally) => {
      for (const r of rows) {
        const t = out.get(cairoDayOfStamp(r.at) as string);
        if (t) t[key]++;
      }
    };
    bump(leads, 'leads');
    bump(made, 'bookings');
    bump(visits, 'examined');
    return out;
  }

  private static sum(days: Map<string, Tally>, from: string, to: string): Tally {
    const t: Tally = { leads: 0, bookings: 0, examined: 0 };
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const x = days.get(d);
      if (x) { t.leads += x.leads; t.bookings += x.bookings; t.examined += x.examined; }
    }
    return t;
  }

  /**
   * The whole dashboard for one doctor (or the whole company) over [from, to]. The period cannot start before the doctor's
   * first lead. The last week is the seven days ending yesterday, judged against the average of up to eight full weeks
   * before it (only weeks after the first lead count).
   */
  async dashboard(companyId: string, q: { doctor_id?: unknown; campaign_id?: unknown; from?: unknown; to?: unknown }) {
    const { doctor, campaign, scope } = await this.scopeOf(companyId, q);
    const today = cairoDay();
    const first = await this.firstLeadDay(companyId, scope);
    let from = isDay(q.from) ? q.from : first ?? addDays(today, -29);
    const to = isDay(q.to) && q.to <= today ? q.to : today;
    if (first && from < first) from = first;
    if (from > to) throw new BadRequestException('من لازم تكون قبل لـ');

    const lastWeekTo = addDays(today, -1);
    const lastWeekFrom = addDays(today, -7);
    const baseWeeks = 8;
    const weeks12From = addDays(to, -83);
    const fetchFrom = [from, weeks12From, addDays(lastWeekFrom, -7 * baseWeeks)].sort()[0];
    const days = await this.daily(companyId, scope, fetchFrom, today);

    // the period
    const totals = MediaService.sum(days, from, to);
    const span = daysBetween(from, to);
    const perWeek = (n: number) => round1((n / span) * 7);

    // what became of the leads that arrived in it
    const facts = await this.leadFacts(companyId, scope, from, to);
    const statuses: Record<string, number> = Object.fromEntries(MEDIA_STATUS_ORDER.map((s) => [s, 0]));
    for (const f of facts) statuses[f.status] = (statuses[f.status] ?? 0) + 1;
    const interest = {
      veryInterested: statuses.very_interested ?? 0,
      interested: statuses.interested ?? 0,
      notInterested: statuses.not_interested ?? 0,
      unreached: (statuses.no_answer ?? 0) + (statuses.unreachable ?? 0),
    };

    // the last week against the full weeks before it
    const baseline: Tally[] = [];
    for (let i = 1; i <= baseWeeks; i++) {
      const wTo = addDays(lastWeekTo, -7 * i);
      const wFrom = addDays(wTo, -6);
      if (!first || wFrom < first) break;
      baseline.push(MediaService.sum(days, wFrom, wTo));
    }
    const lastWeek = MediaService.sum(days, lastWeekFrom, lastWeekTo);
    let verdict: null | { from: string; to: string; level: 'good' | 'watch' | 'bad'; label: string; rows: { key: keyof Tally; value: number; average: number; change: number | null }[] } = null;
    if (baseline.length && first && first <= lastWeekFrom) {
      const avg = (k: keyof Tally) => round1(baseline.reduce((s, w) => s + w[k], 0) / baseline.length);
      const rows = (['leads', 'bookings', 'examined'] as const).map((key) => {
        const average = avg(key);
        return { key, value: lastWeek[key], average, change: average ? Math.round(((lastWeek[key] - average) / average) * 100) : null };
      });
      const change = (k: keyof Tally) => rows.find((r) => r.key === k)!.change ?? 0;
      const level = change('bookings') >= -10 && change('leads') >= -15 ? 'good' : change('bookings') >= -35 ? 'watch' : 'bad';
      verdict = { from: lastWeekFrom, to: lastWeekTo, level, label: { good: 'أداء جيد', watch: 'يحتاج متابعة', bad: 'متراجع، يحتاج تدخلًا' }[level], rows };
    }

    // twelve weeks ending on the period's last day, and the period day by day
    const weeks = [];
    for (let i = 11; i >= 0; i--) {
      const wTo = addDays(to, -7 * i);
      const wFrom = addDays(wTo, -6);
      weeks.push({ from: wFrom, to: wTo, ...MediaService.sum(days, wFrom, wTo) });
    }
    const daily = [];
    for (let d = from; d <= to; d = addDays(d, 1)) daily.push({ day: d, ...(days.get(d) ?? { leads: 0, bookings: 0, examined: 0 }) });

    const labels = outcomeLabelsOf(await companyTerms(this.ds, companyId));
    return {
      doctor,
      campaign,
      from,
      to,
      today,
      firstLeadDay: first,
      verdict,
      totals: { ...totals, weekly: { leads: perWeek(totals.leads), bookings: perWeek(totals.bookings), examined: perWeek(totals.examined) } },
      interest,
      statuses: MEDIA_STATUS_ORDER.map((s) => ({ status: s, label: labels[s] ?? s, n: statuses[s] ?? 0 }))
        .concat(Object.keys(statuses).filter((s) => !MEDIA_STATUS_ORDER.includes(s)).map((s) => ({ status: s, label: labels[s] ?? s, n: statuses[s] }))),
      cohort: { leads: facts.length, booked: facts.filter((f) => f.booked).length, examined: facts.filter((f) => f.examined).length },
      weeks,
      daily,
    };
  }

  /**
   * The month in weeks (1-7, 8-14, 15-21, 22 to the end). Each week is the leads that ARRIVED in it and what became of
   * them by today. A week's results show three days after it ends, so late bookings catch up; before that only its
   * lead count shows.
   */
  async weekly(companyId: string, q: { doctor_id?: unknown; campaign_id?: unknown; month?: unknown }) {
    const { doctor, campaign, scope } = await this.scopeOf(companyId, q);
    const today = cairoDay();
    const month = isMonth(q.month) ? q.month : today.slice(0, 7);
    const first = await this.firstLeadDay(companyId, scope);
    const months: string[] = [];
    if (first) for (let m = first.slice(0, 7); m <= today.slice(0, 7); m = addDays(lastDayOfMonth(m), 1).slice(0, 7)) months.unshift(m);
    if (!months.includes(month)) months.unshift(month);

    const end = lastDayOfMonth(month);
    const bounds = [
      [`${month}-01`, `${month}-07`],
      [`${month}-08`, `${month}-14`],
      [`${month}-15`, `${month}-21`],
      [`${month}-22`, end],
    ];
    const facts = bounds[0][0] <= today ? await this.leadFacts(companyId, scope, bounds[0][0], end < today ? end : today) : [];
    const names = ['الأسبوع الأول', 'الأسبوع الثاني', 'الأسبوع الثالث', 'الأسبوع الرابع'];
    const weeks = bounds.map(([from, to], i) => {
      const readyOn = addDays(to, 3);
      const state = from > today ? 'future' : today >= readyOn ? 'ready' : 'running';
      const inWeek = facts.filter((f) => f.day >= from && f.day <= to);
      const leads = inWeek.length;
      const base = { name: names[i], from, to, readyOn, state, leads: state === 'future' ? null : leads };
      if (state !== 'ready') return { ...base, results: null };
      const booked = inWeek.filter((f) => f.booked).length;
      const notBooked = inWeek.filter((f) => !f.booked);
      const n = (k: number) => ({ n: k, pct: pct(k, leads) });
      return {
        ...base,
        results: {
          interested: n(notBooked.filter((f) => INTERESTED.includes(f.status)).length),
          notInterested: n(notBooked.filter((f) => f.status === 'not_interested').length),
          unreached: n(notBooked.filter((f) => UNREACHED.includes(f.status)).length),
          booked: n(booked),
          examined: n(inWeek.filter((f) => f.examined).length),
          plan: n(inWeek.filter((f) => f.plan).length),
        },
      };
    });
    return { doctor, campaign, month, months, today, weeks };
  }

  /**
   * Every campaign of the company over [from, to] (default the last 30 days), each with what became of the leads that
   * arrived in it by today: called, reached, interested, booked, examined, no-show, plan started, and how many calls
   * were made on them. With a doctor, only that doctor's leads and the campaigns that can bring him leads. A campaign
   * with no leads in the period still shows while it is marked active, so a campaign that stopped bringing leads is seen.
   */
  async campaigns(companyId: string, q: { doctor_id?: unknown; from?: unknown; to?: unknown }) {
    const doctor = await this.doctorOf(companyId, q.doctor_id);
    const doctorId = doctor?.id ?? null;
    const today = cairoDay();
    const to = isDay(q.to) && q.to <= today ? q.to : today;
    const from = isDay(q.from) ? q.from : addDays(to, -29);
    if (from > to) throw new BadRequestException('من لازم تكون قبل لـ');
    const range = [sqlStamp(cairoDayRange(from).start), sqlStamp(cairoDayRange(to).end)];
    const w = scopeSql({ doctorId, campaignId: null });

    const list: any[] = await this.ds.query(
      `SELECT c.id, c.name, c.active, c.doctor_id AS doctorId, c.all_doctors AS allDoctors, d.name AS doctorName, s.name AS serviceName,
              c.form_slug AS formSlug, c.form_enabled AS formEnabled,
              (SELECT COUNT(*) FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id) AS doctorCount,
              (SELECT COUNT(*) FROM doctor_sheets x WHERE x.company_id = c.company_id AND x.campaign_id = c.id) AS sheets,
              (SELECT MIN(l.created_at) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id) AS firstAt,
              (SELECT MAX(l.created_at) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id) AS lastAt
         FROM campaigns c
         LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
         LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id
        WHERE c.company_id = ?${doctorId ? ` AND (c.doctor_id = ? OR c.all_doctors = 1
              OR EXISTS (SELECT 1 FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?))` : ''}`,
      doctorId ? [companyId, doctorId, doctorId] : [companyId],
    );
    const reached = REACHED_STATUSES.map((x) => `'${x}'`).join(',');
    const anyBooking = (extra = '') => `EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id${extra})`;
    const [facts, calls]: any[][] = await Promise.all([
      this.ds.query(
        `SELECT l.campaign_id AS campaignId, COUNT(*) AS leads,
                SUM(EXISTS (SELECT 1 FROM call_results r WHERE r.company_id = l.company_id AND r.lead_id = l.id AND r.kind = 'lead')) AS called,
                SUM(l.status IN (${reached}) OR ${anyBooking()}) AS reached,
                SUM(l.status = 'new') AS waiting,
                SUM(l.status IN ('very_interested', 'interested', 'follow_up')) AS interested,
                SUM(l.status = 'not_interested') AS notInterested,
                SUM(l.status IN ('no_answer', 'unreachable')) AS unreached,
                SUM(${anyBooking(" AND b.status <> 'cancelled'")}) AS booked,
                SUM(${anyBooking(" AND b.status = 'examined'")}) AS examined,
                SUM(${anyBooking(" AND b.status = 'no_show'")}) AS noShow,
                SUM(EXISTS (SELECT 1 FROM fin_cases f JOIN bookings b ON b.company_id = f.company_id AND b.id = f.booking_id
                             WHERE f.company_id = l.company_id AND b.lead_id = l.id AND f.plan_started = 1)) AS plans
           FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
          WHERE l.company_id = ?${w.sql} AND l.created_at >= ? AND l.created_at < ?
          GROUP BY l.campaign_id`,
        [companyId, ...w.args, ...range],
      ),
      this.ds.query(
        `SELECT l.campaign_id AS campaignId, COUNT(*) AS calls
           FROM call_results r
           JOIN leads l ON l.company_id = r.company_id AND l.id = r.lead_id
           JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
          WHERE r.company_id = ? AND r.kind = 'lead'${w.sql} AND l.created_at >= ? AND l.created_at < ?
          GROUP BY l.campaign_id`,
        [companyId, ...w.args, ...range],
      ),
    ]);
    const num = (v: unknown) => Number(v ?? 0) || 0;
    const byCampaign = new Map(facts.map((f) => [Number(f.campaignId), f]));
    const callsOf = new Map(calls.map((r) => [Number(r.campaignId), num(r.calls)]));
    const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
    const rates = (r: { leads: number; reached: number; booked: number; examined: number; plans: number }) => ({
      reached: rate(r.reached, r.leads),
      booked: rate(r.booked, r.leads),
      examined: rate(r.examined, r.leads),
      showUp: rate(r.examined, r.booked),
      plans: rate(r.plans, r.examined),
    });
    const keys = ['leads', 'called', 'reached', 'waiting', 'interested', 'notInterested', 'unreached', 'booked', 'examined', 'noShow', 'plans'] as const;
    const rows: CampaignPerformance[] = list
      .map((c) => {
        const id = Number(c.id);
        const f = byCampaign.get(id) ?? {};
        const counts = Object.fromEntries(keys.map((k) => [k, num(f[k])])) as Record<(typeof keys)[number], number>;
        return {
          id,
          name: c.name,
          active: c.active == null ? true : !!Number(c.active),
          doctorName: c.doctorName ?? null,
          allDoctors: !!Number(c.allDoctors),
          doctorCount: c.doctorId != null ? 1 : num(c.doctorCount),
          service: c.serviceName ?? null,
          sheets: num(c.sheets),
          form: !!c.formSlug && !!Number(c.formEnabled),
          firstLeadDay: c.firstAt ? cairoDayOfStamp(c.firstAt) : null,
          lastLeadDay: c.lastAt ? cairoDayOfStamp(c.lastAt) : null,
          ...counts,
          calls: callsOf.get(id) ?? 0,
          rates: rates(counts),
        };
      })
      .filter((r) => r.leads > 0 || r.active)
      .sort((a, b) => b.leads - a.leads || b.booked - a.booked || b.id - a.id);
    const totals = Object.fromEntries([...keys, 'calls'].map((k) => [k, rows.reduce((t, r) => t + (r as any)[k], 0)])) as Record<(typeof keys)[number] | 'calls', number>;
    return { doctor, from, to, today, rows, totals: { ...totals, rates: rates(totals) } };
  }

  /** The leads that arrived in [from, to] as a workbook: all of them, the ones examined, or the ones who started their plan. */
  async export(companyId: string, q: { doctor_id?: unknown; campaign_id?: unknown; from?: unknown; to?: unknown; kind?: unknown }): Promise<{ file: Buffer; name: string }> {
    const { scope } = await this.scopeOf(companyId, q);
    const today = cairoDay();
    if (!isDay(q.from) || !isDay(q.to) || q.from > q.to) throw new BadRequestException('اختار فترة مظبوطة');
    const to = q.to > today ? today : q.to;
    const kind: ExportKind = q.kind === 'examined' || q.kind === 'plan' ? q.kind : 'all';
    const facts = (await this.leadFacts(companyId, scope, q.from, to)).filter((f) => kind === 'all' || (kind === 'examined' ? f.examined : f.plan));
    const ids = facts.map((f) => f.id);
    const detail = new Map<number, any>();
    for (let i = 0; i < ids.length; i += 1000) {
      const part = ids.slice(i, i + 1000);
      const rows = await this.ds.query(
        `SELECT l.id, l.name, l.phone, l.whatsapp_phone, l.created_at, d.name AS doctor, c.name AS campaign, s.name AS service, u.name AS owner
           FROM leads l
           JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
           LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
           LEFT JOIN services s ON s.company_id = l.company_id AND s.id = l.service_id
           LEFT JOIN users u ON u.id = l.owner_user_id
          WHERE l.company_id = ? AND l.id IN (${part.map(() => '?').join(',')})`,
        [companyId, ...part],
      );
      for (const r of rows) detail.set(Number(r.id), r);
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('الليدز', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'الاسم', key: 'name', width: 26 },
      { header: 'رقم الهاتف', key: 'phone', width: 16 },
      { header: 'رقم الواتساب', key: 'whatsapp', width: 16 },
      { header: 'الدكتور', key: 'doctor', width: 22 },
      { header: 'الحملة', key: 'campaign', width: 22 },
      { header: 'الخدمة', key: 'service', width: 18 },
      { header: 'يوم الدخول', key: 'day', width: 14 },
      { header: 'الحالة', key: 'status', width: 16 },
      { header: 'حجز', key: 'booked', width: 8 },
      { header: 'كشف', key: 'examined', width: 8 },
      { header: 'بدأ الخطة', key: 'plan', width: 10 },
      { header: 'الموظف', key: 'owner', width: 20 },
    ];
    ws.getRow(1).font = { bold: true };
    const labels = outcomeLabelsOf(await companyTerms(this.ds, companyId));
    const yes = (b: boolean) => (b ? 'آه' : '');
    for (const f of facts.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id))) {
      const r = detail.get(f.id) ?? {};
      ws.addRow({
        name: r.name ?? '', phone: r.phone ?? '', whatsapp: r.whatsapp_phone ?? '', doctor: r.doctor ?? '', campaign: r.campaign ?? '',
        service: r.service ?? '', day: f.day, status: labels[f.status] ?? f.status, booked: yes(f.booked), examined: yes(f.examined),
        plan: yes(f.plan), owner: r.owner ?? '',
      });
    }
    const label = { all: 'leads', examined: 'examined', plan: 'plan' }[kind];
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), name: `${label}-${q.from}-${to}.xlsx` };
  }
}

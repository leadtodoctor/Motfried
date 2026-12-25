import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { withStatusNames } from '../../common/terms/company-wording';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, cairoWallStamp, sqlStamp } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { effectiveProfile, statusLabelsOf } from '../../modules/companies/industry/industries';
import { ReportAi } from './report-ai';
import { summariseNotes } from './report-notes';
import { doctorCampaignBreakdown } from '../campaigns/doctor-campaigns';
import { COUNTED_RETURNS } from '../leads/lead-returns';
import { LEADS_PERIOD_HINT } from '../../domain/core/lead-doctor';

export const REPORT_STATUS_LABELS: Record<string, string> = {
  new: 'جديد', no_answer: 'لم يرد', very_interested: 'مهتم جداً', interested: 'مهتم', not_interested: 'غير مهتم',
  booked: 'تم الحجز', examined: 'تم الكشف', no_show: 'لم يحضر', follow_up: 'متابعة لاحقة', unreachable: 'مغلق - لا يرد',
};
export const REPORT_STATUS_ORDER = ['very_interested', 'interested', 'follow_up', 'booked', 'examined', 'no_show', 'not_interested', 'no_answer', 'unreachable', 'new'];
/** Fallback words for a status, when no company is in hand; a company's own words come from statusLabelsOf. */
/** A lead or a visit with no service written on it. Neutral on purpose: the platform serves many industries. */
export const UNSPECIFIED_SERVICE = 'غير محدد';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);

/**
 * The doctor's report: everything the system knows about one unit's leads over a period, in one page the dashboard prints.
 * Leads that ARRIVED in the period (by what they are now), bookings MADE in it and visits whose DAY falls in it (by how they
 * ended), plans started (from the accounts' cases), services, and the reps' follow-up notes summarised (counting, and AI if a key exists).
 */
@Injectable()
export class DoctorReportService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly ai: ReportAi) {}

  /** The company's profile, refusing one whose industry has no doctor's report. */
  private async profileFor(companyId: string) {
    const [c] = await this.ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
    const profile = effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features));
    if (!profile.features.unit_report) {
      throw new ForbiddenException('تقرير الطبيب غير مفعّل لهذه الشركة');
    }
    return { c, profile };
  }

  /** The doctor, when they are the company's and within the caller's reach. */
  private async doctorFor(user: TenantPrincipal, companyId: string, doctorId: number) {
    const [d] = await this.ds.query(
      'SELECT id, name, city, team_id AS teamId, phone, whatsapp, address, hours, active FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    if (!hasPermission(user, 'scope.all_teams') && (d.teamId == null || Number(d.teamId) !== Number(user.team_id))) {
      throw new ForbiddenException('الطبيب ليس من فريقك');
    }
    return d;
  }

  /** «ملاحظات» under the report: one per doctor, whatever the period, shared by every manager who opens it. */
  async note(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    await this.profileFor(companyId);
    await this.doctorFor(user, companyId, doctorId);
    const [r] = await this.ds.query('SELECT report_note AS note FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    return { note: r?.note ?? '' };
  }

  async saveNote(user: TenantPrincipal, doctorId: number, note: string) {
    const companyId = tenantScope(user) as string;
    await this.profileFor(companyId);
    await this.doctorFor(user, companyId, doctorId);
    await this.ds.query('UPDATE doctors SET report_note = ? WHERE company_id = ? AND id = ?', [note.trim() ? note : null, companyId, doctorId]);
    return { note: note.trim() ? note : '' };
  }

  async build(user: TenantPrincipal, doctorId: number, q: { from?: unknown; to?: unknown; ai?: unknown }) {
    const companyId = tenantScope(user) as string;
    const { c, profile } = await this.profileFor(companyId);
    profile.terms = await withStatusNames(this.ds, companyId, profile.terms);
    const statusLabels = statusLabelsOf(profile.terms) as Record<string, string>;
    const today = cairoDay();
    const from = isDay(q.from) ? q.from : `${today.slice(0, 7)}-01`;
    const to = isDay(q.to) ? q.to : today;
    if (from > to) throw new BadRequestException('من لازم تكون قبل لـ');

    const d = await this.doctorFor(user, companyId, doctorId);

    const start = sqlStamp(cairoDayRange(from).start);
    const end = sqlStamp(cairoDayRange(to).end);
    const scope = 'JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id AND COALESCE(l.doctor_id, c.doctor_id) = ?';

    const statusRows = await this.ds.query(
      `SELECT ${LEADS_PERIOD_HINT} l.status, COUNT(*) AS n FROM leads l ${scope} WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY l.status`,
      [doctorId, companyId, start, end]);
    const byStatus: Record<string, number> = Object.fromEntries(REPORT_STATUS_ORDER.map((s) => [s, 0]));
    let total = 0;
    for (const r of statusRows) { byStatus[r.status] = (byStatus[r.status] || 0) + Number(r.n); total += Number(r.n); }
    // people who registered again for this doctor in the period with a number the company already had
    const [back] = await this.ds.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(r.action = 'version'), 0) AS versions FROM lead_returns r JOIN campaigns c ON c.company_id = r.company_id AND c.id = r.campaign_id
        WHERE r.company_id = ? AND COALESCE(r.doctor_id, c.doctor_id) = ? AND r.action IN (${COUNTED_RETURNS.map(() => '?').join(',')})
          AND r.registered_at >= ? AND r.registered_at < ?`,
      [companyId, doctorId, ...COUNTED_RETURNS, start, end]);
    const returned = Number(back?.n ?? 0);
    // a version is already a lead of the period (in total); a repeat made none
    const repeats = returned - Number(back?.versions ?? 0);
    const bySource = (await this.ds.query(
      `SELECT ${LEADS_PERIOD_HINT} COALESCE(l.source, 'unknown') AS kind, COUNT(*) AS n FROM leads l ${scope}
       WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY 1 ORDER BY MIN(l.id)`, [doctorId, companyId, start, end]))
      .map((r: any) => ({ kind: r.kind, n: Number(r.n) }));

    const [made] = await this.ds.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(b.status = 'cancelled'), 0) AS cancelled FROM bookings b
       JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${scope}
       WHERE b.company_id = ? AND b.created_at >= ? AND b.created_at < ?`, [doctorId, companyId, start, end]);
    const visits = { total: 0, examined: 0, noShow: 0, cancelled: 0, unrecorded: 0 };
    for (const r of await this.ds.query(
      `SELECT b.status, COUNT(*) AS n FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${scope}
       WHERE b.company_id = ? AND b.scheduled_for >= ? AND b.scheduled_for < ? GROUP BY b.status`, [doctorId, companyId, start, end])) {
      const n = Number(r.n);
      visits.total += n;
      if (r.status === 'examined') visits.examined += n;
      else if (r.status === 'no_show') visits.noShow += n;
      else if (r.status === 'cancelled') visits.cancelled += n;
      else visits.unrecorded += n;
    }

    const [cases] = await this.ds.query(
      `SELECT COUNT(*) AS examined, COALESCE(SUM(plan_started = 1), 0) AS startedOfThese FROM fin_cases
       WHERE company_id = ? AND doctor_id = ? AND arrived = 1 AND day >= ? AND day <= ?`, [companyId, doctorId, from, to]);
    const [st] = await this.ds.query(
      `SELECT COUNT(*) AS n FROM fin_cases WHERE company_id = ? AND doctor_id = ? AND arrived = 1 AND plan_started = 1
       AND plan_started_on >= ? AND plan_started_on <= ?`, [companyId, doctorId, from, to]);
    const started = Number(st.n);
    // Who started the plan in the period, each with the service they came for: the booking's service, else the lead's,
    // else (a case typed by hand, no booking) the service on this doctor's lead with the same phone.
    const startedList = (await this.ds.query(
      `SELECT fc.id, fc.case_name AS name, fc.phone, fc.day, fc.plan_started_on AS startedOn,
              COALESCE(e.name, fc.employee_name) AS employee, b.lead_id AS leadId,
              COALESCE(sb.name, sl.name, (
                SELECT s2.name FROM leads l2
                JOIN campaigns c2 ON c2.company_id = l2.company_id AND c2.id = l2.campaign_id AND COALESCE(l2.doctor_id, c2.doctor_id) = ?
                JOIN services s2 ON s2.company_id = l2.company_id AND s2.id = l2.service_id
                WHERE l2.company_id = fc.company_id AND fc.phone IS NOT NULL AND fc.phone <> '' AND l2.phone = fc.phone
                ORDER BY l2.id DESC LIMIT 1)) AS service
       FROM fin_cases fc
       LEFT JOIN fin_employees e ON e.company_id = fc.company_id AND e.id = fc.employee_id
       LEFT JOIN bookings b ON b.company_id = fc.company_id AND b.id = fc.booking_id
       LEFT JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
       LEFT JOIN services sb ON sb.company_id = b.company_id AND sb.id = b.service_id
       LEFT JOIN services sl ON sl.company_id = l.company_id AND sl.id = l.service_id
       WHERE fc.company_id = ? AND fc.doctor_id = ? AND fc.arrived = 1 AND fc.plan_started = 1
         AND fc.plan_started_on >= ? AND fc.plan_started_on <= ?
       ORDER BY fc.plan_started_on DESC, fc.id DESC`, [doctorId, companyId, doctorId, from, to]))
      .map((r: any) => ({ id: Number(r.id), name: r.name, phone: r.phone, day: r.day, startedOn: r.startedOn, employee: r.employee,
        leadId: r.leadId == null ? null : Number(r.leadId), service: r.service || UNSPECIFIED_SERVICE }));

    // A clinic's examinations in the period, one row each: the visits marked «تم الكشف» whose day falls in it, with the
    // service, the doctor who examined, the lead and the call-centre rep who owns it (else the one who booked it).
    // Other industries get none: the list is a clinic's.
    const examinations = c?.industry === 'clinic' ? (await this.ds.query(
      `SELECT b.id, b.scheduled_for AS at, l.id AS leadId, COALESCE(NULLIF(b.case_name, ''), l.name) AS name, l.phone,
              COALESCE(sb.name, sl.name) AS service, dr.name AS doctor, COALESCE(uo.name, ub.name) AS rep
       FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${scope}
       LEFT JOIN doctors dr ON dr.company_id = l.company_id AND dr.id = COALESCE(l.doctor_id, c.doctor_id)
       LEFT JOIN services sb ON sb.company_id = b.company_id AND sb.id = b.service_id
       LEFT JOIN services sl ON sl.company_id = l.company_id AND sl.id = l.service_id
       LEFT JOIN users uo ON uo.id = l.owner_user_id
       LEFT JOIN users ub ON ub.id = b.booked_by_user_id
       WHERE b.company_id = ? AND b.status = 'examined' AND b.scheduled_for >= ? AND b.scheduled_for < ?
       ORDER BY b.scheduled_for DESC, b.id DESC`, [doctorId, companyId, start, end]))
      .map((r: any) => ({ id: Number(r.id), day: cairoDayOfStamp(r.at), leadId: Number(r.leadId), name: r.name, phone: r.phone,
        service: r.service || UNSPECIFIED_SERVICE, doctor: r.doctor ?? d.name, rep: r.rep ?? null })) : undefined;

    const serviceMap = new Map<string, { name: string; leads: number; booked: number; examined: number; started: number; byStatus: Record<string, number> }>();
    const service = (name: string | null) => {
      const key = name || UNSPECIFIED_SERVICE;
      if (!serviceMap.has(key)) serviceMap.set(key, { name: key, leads: 0, booked: 0, examined: 0, started: 0, byStatus: {} });
      return serviceMap.get(key)!;
    };
    // Each service's leads split by the status they are in now (the same statuses as the report's own breakdown).
    for (const r of await this.ds.query(
      `SELECT ${LEADS_PERIOD_HINT} s.name, l.status, COUNT(*) AS n FROM leads l ${scope} LEFT JOIN services s ON s.company_id = l.company_id AND s.id = l.service_id
       WHERE l.company_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY s.name, l.status`, [doctorId, companyId, start, end])) {
      const s = service(r.name);
      const n = Number(r.n);
      s.leads += n;
      s.byStatus[r.status] = (s.byStatus[r.status] || 0) + n;
    }
    for (const r of await this.ds.query(
      `SELECT COALESCE(sb.name, sl.name) AS name, b.status, COUNT(*) AS n FROM bookings b
       JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${scope}
       LEFT JOIN services sb ON sb.company_id = b.company_id AND sb.id = b.service_id
       LEFT JOIN services sl ON sl.company_id = l.company_id AND sl.id = l.service_id
       WHERE b.company_id = ? AND b.scheduled_for >= ? AND b.scheduled_for < ? AND b.status <> 'cancelled'
       GROUP BY COALESCE(sb.name, sl.name), b.status`, [doctorId, companyId, start, end])) {
      const s = service(r.name);
      s.booked += Number(r.n);
      if (r.status === 'examined') s.examined += Number(r.n);
    }
    for (const c of startedList) service(c.service).started += 1;
    const services = [...serviceMap.values()].sort((a, b) => b.leads + b.booked - (a.leads + a.booked));
    const offered = (await this.ds.query(
      `SELECT DISTINCT s.name FROM services s WHERE s.company_id = ? AND s.active = 1 AND (
         EXISTS (SELECT 1 FROM leads l ${scope} WHERE l.company_id = s.company_id AND l.service_id = s.id)
         OR EXISTS (SELECT 1 FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id ${scope}
                    WHERE b.company_id = s.company_id AND b.service_id = s.id))
       ORDER BY s.name`, [companyId, doctorId, doctorId])).map((r: any) => r.name);

    const [all] = await this.ds.query(`SELECT ${LEADS_PERIOD_HINT} COUNT(*) AS n FROM leads l ${scope} WHERE l.company_id = ?`, [doctorId, companyId]);

    // Only the after-visit follow-up notes: a lead's own notes are about getting the client in, these are about what they said after.
    const notes: string[] = (await this.ds.query(
      `SELECT f.note AS t FROM fin_case_followups f JOIN fin_cases c ON c.company_id = f.company_id AND c.id = f.case_id
       WHERE f.company_id = ? AND c.doctor_id = ? AND f.created_at >= ? AND f.created_at < ? AND f.note IS NOT NULL AND f.note <> ''`,
      [companyId, doctorId, start, end])).map((r: any) => r.t);

    const period = { from, to };
    const ai = String(q.ai) === '0' ? { status: 'skipped' } : await this.ai.summarise(d.name, period, notes);
    const madeN = Number(made.n);
    return {
      generatedAt: cairoWallStamp(),
      period,
      doctor: { id: Number(d.id), name: d.name, city: d.city, phone: d.phone, whatsapp: d.whatsapp, address: d.address, hours: d.hours, active: Boolean(Number(d.active)), services: offered },
      leads: {
        total, allTime: Number(all.n), returned, registrations: total + repeats,
        byStatus: REPORT_STATUS_ORDER.map((s) => ({ status: s, label: statusLabels[s] ?? REPORT_STATUS_LABELS[s], n: byStatus[s] || 0, pct: pct(byStatus[s] || 0, total) })),
        interested: (byStatus.interested || 0) + (byStatus.very_interested || 0),
        veryInterested: byStatus.very_interested || 0,
        interestedOnly: byStatus.interested || 0,
        notInterested: byStatus.not_interested || 0,
        bySource,
      },
      bookings: { made: madeN, madeCancelled: Number(made.cancelled), visits },
      cases: { examined: Number(cases.examined), startedOfThese: Number(cases.startedOfThese), started, startedList },
      examinations,
      // Started is measured against the accounts' examinations, not the system's bookings alone: sheet rows are cases too.
      funnel: { bookedPct: pct(madeN, total), examinedPct: pct(visits.examined, visits.total), startedPct: pct(started, Number(cases.examined)) },
      services,
      // each campaign's share: where this doctor's patients came from and what became of them
      campaigns: await doctorCampaignBreakdown(this.ds, companyId, doctorId, start, end),
      notes: summariseNotes(notes),
      ai,
    };
  }
}

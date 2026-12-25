import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, cairoWallStamp, sqlStamp } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { inList, likeArg, renewAlias } from '../../common/slug/path-slug';
import { effectiveProfile } from '../../modules/companies/industry/industries';
import { doctorCampaignBreakdown } from '../campaigns/doctor-campaigns';

const TOKEN_TTL = '30d';
const PASSWORD_MIN = 6;
const NOT_USABLE = 'كلمة المرور خاطئة أو الرابط غير فعّال';
const CHANGED = 'تغيّر الرابط أو أُوقف؛ اطلب الرابط الجديد من الشركة';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const newSlug = () => randomBytes(8).toString('hex');
/** An address part as typed or as sent percent-encoded (an Arabic name). */
const plainSlug = (v: unknown) => { const s = String(v || ''); try { return decodeURIComponent(s).slice(0, 100); } catch { return s.slice(0, 100); } };
const wall = (v: unknown) => (v ? cairoWallStamp(new Date(v as any)).slice(0, 16) : null);
/** The period the campaign results cover (the days the leads arrived); missing ends are open. */
export interface CampaignRange { from?: string; to?: string }
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
/** How far back the clinic page lists leads (by the day they arrived). */
const LEAD_DAYS = 180;
const EVENTS_CHUNK = 400;
/** A number the clinic does not need yet (no booking): the start and the last three digits only. */
const masked = (p: unknown) => {
  const d = String(p ?? '').replace(/\D/g, '');
  return d.length > 6 ? `${d.slice(0, 3)}${'•'.repeat(d.length - 6)}${d.slice(-3)}` : d ? '•••' : null;
};
/** What became of a lead with no live booking, in the clinic's words. */
const LEAD_RESULT: Record<string, string> = {
  very_interested: 'following', interested: 'following', follow_up: 'following', new: 'trying', no_answer: 'trying',
  unreachable: 'unreachable', not_interested: 'not_interested', examined: 'attended', no_show: 'no_show', booked: 'booked',
};

/** What a booking is, in the clinic's terms, from the row's own fields. */
export function clinicStateOf(b: { status: string; scheduledFor: string; reminderOutcome: string | null }, today: string) {
  if (b.status === 'cancelled') return 'cancelled';
  if (b.status === 'examined') return 'attended';
  if (b.status === 'no_show') return 'no_show';
  // a visit day that passed with nothing recorded is the clinic's own loose end, whatever the reminder call said before it
  if (String(b.scheduledFor).slice(0, 10) < today) return 'overdue';
  if (b.reminderOutcome === 'reminder_confirmed') return 'confirmed';
  if (b.reminderOutcome === 'reminder_rescheduled') return 'moved';
  if (b.reminderOutcome === 'reminder_no_answer') return 'unreached';
  return 'pending';
}

/**
 * The clinic's own page. One link per doctor behind a password the dashboard sets, showing every booking the clinic has
 * with its state and its story. Strictly read-only: there is no write route, so nothing the clinic does can move a booking.
 * Its session is its own kind of token (`kind: 'clinic'`, no `sub`), so it can never pass the staff guard, and a staff token
 * can never open the page.
 */
@Injectable()
export class ClinicPortalService {
  private dummyHash: Promise<string> | null = null;
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly jwt: JwtService) {}

  private async featureOn(companyId: string) {
    const [c] = await this.ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
    return effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).features.unit_portal;
  }
  private async assertFeature(companyId: string) {
    if (!(await this.featureOn(companyId))) throw new BadRequestException('صفحة العيادة غير مفعّلة لهذه الشركة');
  }

  // ───────────────────────────── the dashboard's side ─────────────────────────────

  /** The readable address of a clinic page (/clinic/<doctor name>), made the first time it is shown. */
  private async clinicAlias(companyId: string, doctorId: number, fresh = false): Promise<string> {
    const [d] = await this.ds.query('SELECT name FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    return renewAlias((sql, params) => this.ds.query(sql, params), 'clinic_portals', 'company_id = ? AND doctor_id = ?', [companyId, doctorId], d?.name ?? '', fresh);
  }

  private view(p: any) {
    // the clinic page is a page of the web app: FRONTEND_URL names it; PUBLIC_BASE_URL is only a fallback
    const base = String(process.env.FRONTEND_URL || process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
    const name = p.alias ?? p.slug;
    return { slug: name, url: `${base}/clinic/${name}`, enabled: Boolean(Number(p.enabled)), lastSeenAt: iso(p.last_seen_at), createdAt: iso(p.created_at), updatedAt: iso(p.updated_at) };
  }
  private async portalOf(companyId: string, doctorId: number) {
    const [p] = await this.ds.query('SELECT * FROM clinic_portals WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    if (p && !p.alias) p.alias = await this.clinicAlias(companyId, doctorId);
    return p ?? null;
  }
  private async doctorOf(companyId: string, doctorId: number) {
    const [d] = await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    return d;
  }

  async get(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    await this.doctorOf(companyId, doctorId);
    await this.assertFeature(companyId);
    const p = await this.portalOf(companyId, doctorId);
    return { portal: p ? this.view(p) : null };
  }

  /** Creates the link on the first call (a password is required then); afterwards changes the password and/or switches it on and off. */
  async put(user: TenantPrincipal, doctorId: number, body: { password?: unknown; enabled?: unknown }) {
    const companyId = tenantScope(user) as string;
    await this.doctorOf(companyId, doctorId);
    await this.assertFeature(companyId);
    const { password, enabled } = body ?? {};
    if (password !== undefined && (typeof password !== 'string' || password.length < PASSWORD_MIN)) throw new BadRequestException(`كلمة المرور يجب ألا تقل عن ${PASSWORD_MIN} أحرف`);
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new BadRequestException('enabled لازم يكون true أو false');
    const existing = await this.portalOf(companyId, doctorId);
    if (!existing) {
      if (!password) throw new BadRequestException('حدد كلمة مرور للعيادة لإنشاء الرابط');
      await this.ds.query(
        'INSERT INTO clinic_portals (company_id, doctor_id, slug, password_hash, enabled, updated_by) VALUES (?,?,?,?,?,?)',
        [companyId, doctorId, newSlug(), await argon2.hash(password as string), enabled === false ? 0 : 1, user.id],
      );
      return { created: true, portal: this.view(await this.portalOf(companyId, doctorId)) };
    }
    const sets = ['updated_at = CURRENT_TIMESTAMP(3)', 'updated_by = ?'];
    const args: any[] = [user.id];
    let revoke = false;
    if (password) { sets.push('password_hash = ?'); args.push(await argon2.hash(password as string)); revoke = true; }
    if (enabled !== undefined) { sets.push('enabled = ?'); args.push(enabled ? 1 : 0); if (!enabled) revoke = true; }
    // a new password or a stop ends every open session on the clinic's side
    if (revoke) sets.push('token_version = token_version + 1');
    await this.ds.query(`UPDATE clinic_portals SET ${sets.join(', ')} WHERE company_id = ? AND doctor_id = ?`, [...args, companyId, doctorId]);
    return { created: false, portal: this.view(await this.portalOf(companyId, doctorId)) };
  }

  /** A fresh link for the same clinic: the old address stops working at once. */
  async rotate(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    await this.doctorOf(companyId, doctorId);
    await this.assertFeature(companyId);
    if (!(await this.portalOf(companyId, doctorId))) throw new NotFoundException('لا يوجد رابط لهذا الطبيب بعد');
    await this.ds.query('UPDATE clinic_portals SET slug = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP(3), updated_by = ? WHERE company_id = ? AND doctor_id = ?', [newSlug(), user.id, companyId, doctorId]);
    // the readable address changes too, so the old link stops working
    await this.clinicAlias(companyId, doctorId, true);
    return { portal: this.view(await this.portalOf(companyId, doctorId)) };
  }

  // ───────────────────────────── the clinic's side ─────────────────────────────

  /** The portal an address names, by either of its two names: the random one issued with the link, or the doctor's readable slug. */
  private async bySlug(slug: string) {
    const clean = plainSlug(slug);
    const select = `SELECT p.*, d.name AS doctorName, d.city, d.active AS doctorActive, d.slug AS doctorSlug FROM clinic_portals p JOIN doctors d ON d.company_id = p.company_id AND d.id = p.doctor_id`;
    const [byPortal] = await this.ds.query(`${select} WHERE p.slug = ? OR p.alias = ?`, [clean, clean]);
    if (byPortal) return byPortal;
    const [byDoctor] = await this.ds.query(`${select} WHERE d.slug = ?`, [clean.toLowerCase()]);
    if (byDoctor) return byDoctor;
    // an earlier address (an Arabic one from before the links turned English); not after the link was re-issued
    const [byEarlier] = clean ? await this.ds.query(`${select} WHERE ${inList('p.prev_aliases')} LIMIT 1`, [likeArg(clean)]).catch(() => []) : [];
    return byEarlier ?? null;
  }
  private addresses(slug: string, p: any) {
    const clean = plainSlug(slug);
    return p.slug === clean || (p.alias && p.alias === clean) || (p.doctorSlug && p.doctorSlug === clean.toLowerCase()) || (!!clean && String(p.prev_aliases ?? '').split('|').includes(clean));
  }
  private async usable(p: any) {
    return Boolean(p && Number(p.enabled) && Number(p.doctorActive) && (await this.featureOn(p.company_id)));
  }

  async login(slug: string, password: unknown) {
    if (typeof password !== 'string' || !password) throw new BadRequestException('أدخل كلمة المرور');
    const p = await this.bySlug(slug);
    const ok = await this.usable(p);
    // one answer for a wrong password, an unknown address and a stopped link, timed alike
    this.dummyHash ??= argon2.hash('not-a-real-clinic-password');
    const matches = await argon2.verify(ok ? p.password_hash : await this.dummyHash, password).catch(() => false);
    if (!ok || !matches) throw new UnauthorizedException(NOT_USABLE);
    await this.ds.query('UPDATE clinic_portals SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND doctor_id = ?', [p.company_id, p.doctor_id]);
    const token = await this.jwt.signAsync({ kind: 'clinic', companyId: p.company_id, doctorId: Number(p.doctor_id), tv: Number(p.token_version) }, { expiresIn: TOKEN_TTL });
    return { token, clinic: { name: p.doctorName, city: p.city ?? null } };
  }

  /** Checks the clinic's session for this address. */
  private async session(slug: string, authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    if (!token) throw new UnauthorizedException('سجّل الدخول الأول');
    let payload: any;
    try { payload = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException('انتهت الجلسة، سجّل الدخول مرة أخرى'); }
    if (payload?.kind !== 'clinic') throw new UnauthorizedException('هذه الجلسة ليست للعيادة');
    const p = await this.bySlug(slug);
    if (!p || p.company_id !== payload.companyId || Number(p.doctor_id) !== Number(payload.doctorId) || !(await this.usable(p)) || !this.addresses(slug, p) || Number(p.token_version) !== Number(payload.tv)) {
      throw new UnauthorizedException(CHANGED);
    }
    return { companyId: p.company_id as string, doctorId: Number(p.doctor_id), name: p.doctorName as string, city: (p.city ?? null) as string | null };
  }

  async bookings(slug: string, authorization: string | undefined, range: CampaignRange = {}) {
    const clinic = await this.session(slug, authorization);
    await this.ds.query('UPDATE clinic_portals SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND doctor_id = ?', [clinic.companyId, clinic.doctorId]);
    return this.board(clinic.companyId, clinic.doctorId, { name: clinic.name, city: clinic.city }, range);
  }

  /**
   * The dashboard's preview of a doctor's clinic page ("صفحات العيادات"): exactly what the clinic sees, without its password,
   * and without counting as the clinic having looked. Works whether or not the clinic link was created yet.
   */
  async preview(user: TenantPrincipal, doctorId: number, range: CampaignRange = {}) {
    const companyId = tenantScope(user) as string;
    await this.assertFeature(companyId);
    const [d] = await this.ds.query('SELECT id, name, city, team_id AS teamId FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    if (!hasPermission(user, 'scope.all_teams') && (d.teamId == null || Number(d.teamId) !== Number(user.team_id))) throw new ForbiddenException('الطبيب ليس من فريقك');
    const portal = await this.portalOf(companyId, doctorId);
    return { ...(await this.board(companyId, doctorId, { name: d.name, city: d.city ?? null }, range)), portal: portal ? this.view(portal) : null };
  }

  /** Every booking of one doctor with its state and its story, plus the examinations the accounts hold with no booking. */
  private async board(companyId: string, doctorId: number, clinic: { name: string; city: string | null }, range: CampaignRange = {}) {
    const today = cairoDay();
    // the first day the clinic has anything in the system (added, or its first lead if older): the page's dates start there
    const [first]: any[] = await this.ds.query(
      `SELECT LEAST(d.created_at, COALESCE((SELECT MIN(l.created_at) FROM leads l LEFT JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
                                            WHERE l.company_id = d.company_id AND COALESCE(l.doctor_id, c.doctor_id) = d.id), d.created_at)) AS firstAt
         FROM doctors d WHERE d.company_id = ? AND d.id = ?`,
      [companyId, doctorId],
    );
    const firstDay = first?.firstAt ? cairoDayOfStamp(first.firstAt) : null;
    const rows: any[] = await this.ds.query(
      `SELECT b.id, b.lead_id AS leadId, b.status, b.scheduled_for AS scheduledFor, b.contacted_at AS contactedAt, b.created_at AS bookedAt,
              b.reminder_call_at AS reminderCallAt, b.reminder_outcome AS reminderOutcome, b.reminder_message_at AS reminderMessageAt, b.notes, b.case_name AS caseName,
              l.name AS leadName, l.phone AS leadPhone, l.whatsapp_phone AS whatsappPhone,
              s.name AS serviceName, u.name AS bookedByName, c.name AS campaignName,
              EXISTS (SELECT 1 FROM fin_cases f WHERE f.company_id = b.company_id AND f.booking_id = b.id AND f.plan_started = 1) AS planStarted
       FROM bookings b
       JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
       JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       LEFT JOIN services s ON s.company_id = b.company_id AND s.id = b.service_id
       LEFT JOIN users u ON u.id = b.booked_by_user_id
       WHERE b.company_id = ? AND COALESCE(l.doctor_id, c.doctor_id) = ?
       ORDER BY b.scheduled_for DESC, b.id DESC`,
      [companyId, doctorId],
    );
    // the bookings are in hand: their events are asked for by id, a few hundred at a time, which MySQL reads off the index
    const events: any[] = [];
    for (let i = 0; i < rows.length; i += EVENTS_CHUNK) {
      events.push(...(await this.ds.query(
        `SELECT e.booking_id AS bookingId, e.kind, e.detail, e.at, u.name AS byName
         FROM booking_events e LEFT JOIN users u ON u.id = e.by_user_id
         WHERE e.company_id = ? AND e.booking_id IN (?)
         ORDER BY e.id`,
        [companyId, rows.slice(i, i + EVENTS_CHUNK).map((b) => Number(b.id))],
      )));
    }
    const byBooking = new Map<number, any[]>();
    for (const e of events) {
      let detail: unknown = null;
      try { detail = e.detail ? JSON.parse(e.detail) : null; } catch { detail = null; }
      const id = Number(e.bookingId);
      byBooking.set(id, [...(byBooking.get(id) ?? []), { kind: e.kind, detail, at: iso(e.at), byName: e.byName }]);
    }
    // The examinations the accounts hold with no booking behind them (typed in by hand): they are what the clinic is billed
    // for, so the clinic sees them as attended visits on their own day. The accounts' notes stay out: they are about bonuses.
    const caseRows: any[] = await this.ds.query(
      `SELECT c.id, c.day, c.case_name AS caseName, c.phone, c.plan_started AS planStarted, COALESCE(e.name, c.employee_name) AS employeeName
       FROM fin_cases c LEFT JOIN fin_employees e ON e.company_id = c.company_id AND e.id = c.employee_id
       WHERE c.company_id = ? AND c.doctor_id = ? AND c.booking_id IS NULL AND c.arrived = 1`,
      [companyId, doctorId],
    );
    const own = rows.map((b) => {
      const scheduledFor = wall(b.scheduledFor)!;
      return {
        ...b, id: Number(b.id), scheduledFor, planStarted: Boolean(Number(b.planStarted)), contactedAt: wall(b.contactedAt), bookedAt: wall(b.bookedAt),
        reminderCallAt: wall(b.reminderCallAt), reminderMessageAt: wall(b.reminderMessageAt),
        state: clinicStateOf({ status: b.status, scheduledFor, reminderOutcome: b.reminderOutcome }, today), events: byBooking.get(Number(b.id)) ?? [],
      };
    });
    const fromCases = caseRows.map((c) => ({
      id: -Number(c.id), status: 'examined', state: 'attended', fromCases: true, planStarted: Boolean(Number(c.planStarted)), scheduledFor: c.day, caseName: c.caseName, leadName: c.caseName,
      leadPhone: String(c.phone || '').split(/[\n,،/]+/)[0].trim() || null, whatsappPhone: null, serviceName: null, notes: null, bookedByName: c.employeeName, events: [],
    }));
    // Every lead the campaign brought in the last months, and what became of it: its live booking when it has one
    // (the latest that is not cancelled), otherwise where the calls stand. A number shows in full only once booked.
    const since = sqlStamp(cairoDayRange(addDays(today, -(LEAD_DAYS - 1))).start);
    const leadRows: any[] = await this.ds.query(
      `SELECT l.id, l.name, l.phone, l.status, l.created_at AS at, s.name AS serviceName
       FROM leads l
       JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
       LEFT JOIN services s ON s.company_id = l.company_id AND s.id = l.service_id
       WHERE l.company_id = ? AND COALESCE(l.doctor_id, c.doctor_id) = ? AND l.created_at >= ?
       ORDER BY l.created_at DESC, l.id DESC LIMIT 5000`,
      [companyId, doctorId, since],
    );
    const liveBooking = new Map<number, (typeof own)[number]>();
    for (const b of own) {
      if (b.state === 'cancelled') continue;
      const id = Number(b.leadId);
      const seen = liveBooking.get(id);
      if (!seen || b.scheduledFor > seen.scheduledFor) liveBooking.set(id, b);
    }
    const leads = leadRows.map((l) => {
      const b = liveBooking.get(Number(l.id));
      const result = b
        ? b.state === 'attended' ? 'attended' : b.state === 'no_show' ? 'no_show' : b.state === 'overdue' ? 'overdue' : 'booked'
        : LEAD_RESULT[l.status] ?? 'trying';
      return {
        id: Number(l.id), name: l.name || null, phone: b ? l.phone : masked(l.phone), arrivedOn: cairoDayOfStamp(l.at), serviceName: l.serviceName ?? null,
        result, booking: b ? { id: b.id, scheduledFor: b.scheduledFor, state: b.state } : null,
      };
    });
    // Each campaign's leads for this doctor and what became of them, over the period the page has picked (the days the
    // leads arrived, Cairo time): ?from=&to= (YYYY-MM-DD, either may be left out). Nothing picked: the last 30 days.
    const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const asked = range.from !== undefined || range.to !== undefined;
    const fromDay = asked ? day(range.from) : addDays(today, -29);
    const toDay = day(range.to) ?? today;
    const cStart = fromDay ? sqlStamp(cairoDayRange(fromDay).start) : '2000-01-01 00:00:00';
    // A dental clinic (sign-up specialty) also reads «ركّب التقويم»: the visit whose case started its plan in the accounts.
    const [co] = await this.ds.query('SELECT specialty FROM companies WHERE id = ?', [companyId]);
    const dental = co?.specialty === 'dentistry';
    const campaigns = await doctorCampaignBreakdown(this.ds, companyId, doctorId, cStart, sqlStamp(cairoDayRange(toDay).end));
    return {
      clinic: { name: clinic.name, city: clinic.city }, dental, today, since: firstDay, generatedAt: new Date().toISOString(), leadDays: LEAD_DAYS, leads, bookings: [...own, ...fromCases],
      campaigns, campaignRange: { from: fromDay, to: toDay },
    };
  }
}

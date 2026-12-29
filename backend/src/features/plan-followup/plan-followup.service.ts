import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { effectiveProfile } from '../../modules/companies/industry/industries';
import { FinanceService } from '../finance/finance.service';
import { DAY_RE, phonesOfCase, str } from '../finance/finance.logic';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import {
  CLOSE_REASON_LABELS, daysBetween, DATED_OUTCOMES, DOUBLE_TAP_MS, EVERY_DAYS, FIRST_AFTER_DAYS, GUARDED_OUTCOMES, MAX_AHEAD_DAYS, MAX_NOTE,
  MAX_TRIES, NO_ANSWER_AFTER_DAYS, NOTE_OUTCOME, OUTCOME_LABELS, OUTCOMES, REP_CLOSE_REASONS, REP_TABS, searchDigits, STALE_AFTER_DAYS, TRY_OUTCOMES,
} from './plan-followup.logic';
import { liveUserId } from '../../common/users/live-user';

export const TRIES_SQL = `(SELECT COUNT(*) FROM fin_case_followups f WHERE f.company_id = c.company_id AND f.case_id = c.id
     AND f.outcome IN ('will_start', 'undecided', 'no_answer') AND (c.followup_reopened_at IS NULL OR f.created_at > c.followup_reopened_at))`;
export const NEXT_ON_SQL = `COALESCE(c.followup_next_on, DATE_FORMAT(DATE_ADD(STR_TO_DATE(c.day, '%Y-%m-%d'), INTERVAL ${FIRST_AFTER_DAYS} DAY), '%Y-%m-%d'))`;
export const STATE_SQL = `CASE WHEN c.plan_started = 1 THEN 'started' WHEN c.followup_closed_at IS NOT NULL THEN 'closed' ELSE 'pending' END`;

/**
 * `u` is whoever rings: the hand-over, else the credited employee's account, else the rep who made the booking - and
 * only while that account is a working rep of the company. Anything else leaves it NULL, which is "unowned".
 */
export const CASE_FROM = `
  FROM fin_cases c
  LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
  LEFT JOIN fin_employees e ON e.company_id = c.company_id AND e.id = c.employee_id
  LEFT JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id
  LEFT JOIN leads ld ON ld.company_id = c.company_id AND ld.id = b.lead_id
  LEFT JOIN campaigns cg ON cg.company_id = ld.company_id AND cg.id = ld.campaign_id
  LEFT JOIN services bsv ON bsv.company_id = b.company_id AND bsv.id = b.service_id
  LEFT JOIN services lsv ON lsv.company_id = ld.company_id AND lsv.id = ld.service_id
  LEFT JOIN company_memberships om ON om.company_id = c.company_id AND om.user_id = COALESCE(c.followup_user_id, e.user_id, b.booked_by_user_id)
       AND om.role = 'sales' AND om.status = 'active' AND ${liveUserId('om.user_id')}
  LEFT JOIN users u ON u.id = om.user_id
  LEFT JOIN users pr ON pr.id = c.plan_reported_by
  LEFT JOIN company_memberships prm ON prm.company_id = c.company_id AND prm.user_id = c.plan_reported_by`;

export const CASE_SELECT = `
  SELECT c.id AS caseId, c.day AS visitDay, c.case_name AS caseName, c.phone, c.notes AS caseNotes,
         c.doctor_id AS doctorId, COALESCE(d.name, c.clinic_name) AS clinicName, d.team_id AS doctorTeamId,
         c.employee_id AS employeeId, COALESCE(e.name, c.employee_name) AS employeeName, e.user_id AS creditedUserId,
         u.id AS ownerUserId, u.name AS ownerName, om.team_id AS ownerTeamId,
         c.plan_started AS planStarted, c.plan_started_on AS planStartedOn, pr.name AS planReportedByName,
         prm.role AS planReportedByRole, ld.name AS leadName, ld.campaign_id AS campaignId, cg.name AS campaignName,
         c.followup_closed_at AS closedAt, c.followup_closed_reason AS closedReason, c.followup_reminded_at AS remindedAt,
         c.booking_id AS bookingId, b.lead_id AS leadId, COALESCE(bsv.name, lsv.name) AS serviceName, c.source, c.followup_user_id AS assignedUserId,
         ${STATE_SQL} AS state, ${NEXT_ON_SQL} AS nextOn, ${TRIES_SQL} AS tries,
         (SELECT COUNT(*) FROM fin_case_followups f WHERE f.company_id = c.company_id AND f.case_id = c.id AND f.outcome <> '${NOTE_OUTCOME}') AS followups${CASE_FROM}`;

/** A case the rep is meant to chase: one with a booking behind it, or one handed to her; started or closed ones always show. */
export const PENDING_HERS_TO_CHASE = `(${STATE_SQL} <> 'pending' OR c.booking_id IS NOT NULL OR c.followup_user_id IS NOT NULL)`;

const failBad = (m: string) => new BadRequestException(m);
const stampOf = (v: unknown) => (v ? sqlStamp(new Date(v as any)) : null);
const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };

export type ShapedCase = Record<string, any>;

@Injectable()
export class PlanFollowupService {
  constructor(@InjectDataSource() private readonly ds: DataSource, readonly finance: FinanceService) {}

  /** The post-visit chase is a clinic feature: other industries' companies have it off unless the owner turns it on. */
  async enabled(companyId: string) {
    const [c] = await this.ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
    return effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).features.plan_followup;
  }
  async assertEnabled(companyId: string) {
    if (!(await this.enabled(companyId))) throw new ForbiddenException('متابعة الخطة غير مفعّلة لهذه الشركة');
  }

  private async historyOf(companyId: string, caseIds: number[]) {
    const out = new Map<number, any[]>(caseIds.map((id) => [id, []]));
    if (!caseIds.length) return out;
    const rows: any[] = await this.ds.query(
      `SELECT f.id, f.case_id AS caseId, f.outcome, f.note, f.next_on AS nextOn, f.evidence, f.created_at AS at, u.name AS byName
       FROM fin_case_followups f LEFT JOIN users u ON u.id = f.user_id
       WHERE f.company_id = ? AND f.case_id IN (${caseIds.map(() => '?').join(',')}) ORDER BY f.created_at DESC, f.id DESC`,
      [companyId, ...caseIds],
    );
    for (const r of rows) {
      out.get(Number(r.caseId))!.push({ ...r, id: Number(r.id), caseId: Number(r.caseId), at: stampOf(r.at), day: cairoDayOfStamp(r.at), outcomeLabel: OUTCOME_LABELS[r.outcome] || r.outcome });
    }
    return out;
  }

  /** The one row shape every list, search and answer uses. */
  async shape(companyId: string, rows: any[], today: string): Promise<ShapedCase[]> {
    const ids = rows.map((r) => Number(r.caseId));
    const history = await this.historyOf(companyId, ids);
    return rows.map((r) => {
      const h = history.get(Number(r.caseId))!;
      // the last ring (a note spends nothing and says nothing of the outcome); the newest note, from a ring or on its own
      const last = h.find((x) => x.outcome !== NOTE_OUTCOME) || null;
      const noted = h.filter((x) => x.note && String(x.note).trim());
      const phones = phonesOfCase(r.phone);
      // the last word with the client: the newest ring or note, else the visit itself
      const visit = DAY_RE.test(String(r.visitDay)) ? String(r.visitDay) : null;
      const lastContactDay = [h[0]?.day, visit].filter(Boolean).sort().pop() || null;
      const daysSinceContact = lastContactDay ? Math.max(0, daysBetween(lastContactDay, today)) : null;
      return {
        ...r,
        caseId: Number(r.caseId),
        doctorId: r.doctorId == null ? null : Number(r.doctorId),
        doctorTeamId: r.doctorTeamId == null ? null : Number(r.doctorTeamId),
        ownerTeamId: r.ownerTeamId == null ? null : Number(r.ownerTeamId),
        employeeId: r.employeeId == null ? null : Number(r.employeeId),
        bookingId: r.bookingId == null ? null : Number(r.bookingId),
        leadId: r.leadId == null ? null : Number(r.leadId),
        campaignId: r.campaignId == null ? null : Number(r.campaignId),
        tries: Number(r.tries) || 0,
        followups: Number(r.followups) || 0,
        closedAt: stampOf(r.closedAt),
        phone: phones[0] || r.phone,
        phones,
        planStarted: Boolean(Number(r.planStarted)),
        daysSinceVisit: DAY_RE.test(String(r.visitDay)) ? Math.max(0, daysBetween(r.visitDay, today)) : null,
        due: r.state === 'pending' && r.nextOn <= today,
        maxTries: MAX_TRIES,
        closedReasonLabel: r.closedReason ? CLOSE_REASON_LABELS[r.closedReason] || r.closedReason : null,
        lastOutcome: last ? last.outcome : null,
        lastOutcomeLabel: last ? last.outcomeLabel : null,
        lastNote: noted.length ? noted[0].note : null,
        lastAt: last ? last.at : null,
        lastContactDay,
        daysSinceContact,
        stale: r.state === 'pending' && daysSinceContact != null && daysSinceContact >= STALE_AFTER_DAYS,
        remindedAt: stampOf(r.remindedAt),
        // the reminder still stands while nobody has talked to the client since it reached the phone
        reminded: r.state === 'pending' && !!r.remindedAt && !!lastContactDay && (cairoDayOfStamp(r.remindedAt) ?? '') >= lastContactDay,
        staleAfterDays: STALE_AFTER_DAYS,
        notes: noted.map((x) => ({ note: x.note, byName: x.byName ?? null, at: x.at, day: x.day, outcomeLabel: x.outcome === NOTE_OUTCOME ? null : x.outcomeLabel })),
        history: h,
      };
    });
  }

  async caseRow(companyId: string, caseId: number, today = cairoDay()) {
    const rows = await this.ds.query(`${CASE_SELECT} WHERE c.company_id = ? AND c.id = ? AND c.arrived = 1`, [companyId, caseId]);
    return rows.length ? (await this.shape(companyId, rows, today))[0] : null;
  }

  // ───────────────────────────── the rep's lists ─────────────────────────────

  /** «لم يبدأ» runs by the visit's day, the oldest first; the app turns the whole list for newest first. */
  async listForRep(companyId: string, userId: string, tab: string, today = cairoDay(), limit = 300) {
    const state = (REP_TABS as readonly string[]).includes(tab) ? tab : 'pending';
    const mine = state === 'started' ? '(u.id = ? OR e.user_id = ?)' : 'u.id = ?';
    const params = state === 'started' ? [userId, userId] : [userId];
    const order = state === 'pending' ? 'c.day, c.id' : state === 'started' ? 'c.plan_started_on DESC, c.id DESC' : 'c.followup_closed_at DESC, c.id DESC';
    const rows = await this.ds.query(
      `${CASE_SELECT} WHERE c.company_id = ? AND c.arrived = 1 AND ${PENDING_HERS_TO_CHASE} AND ${mine} AND ${STATE_SQL} = ? ORDER BY ${order} LIMIT ?`,
      [companyId, ...params, state, limit],
    );
    return this.shape(companyId, rows, today);
  }

  /** A search over all of this rep's examined clients at once: the case name, the lead's name, the clinic, or a run of digits. */
  async searchForRep(companyId: string, userId: string, query: unknown, today = cairoDay(), limit = 100) {
    const text = str(query, 60);
    if (!text) return [];
    // names are matched Arabic-folded ("هبه" finds "هبة", "عبد الله" finds "عبدالله"), numbers on their national digits
    const like = `%${escapeLike(foldText(text))}%`;
    const digits = searchDigits(text);
    const byNumber = digits.length >= 3 ? `%${digits}%` : null;
    const f = (col: string) => `${foldSql(col)} LIKE ? ESCAPE '\\\\'`;
    const rows = await this.ds.query(
      `${CASE_SELECT}
       WHERE c.company_id = ? AND c.arrived = 1 AND (u.id = ? OR e.user_id = ?)
         AND (${f('c.case_name')} OR ${f('ld.name')} OR ${f('ld.alt_name')} OR ${f('c.clinic_name')} OR ${f('d.name')}
              OR (? IS NOT NULL AND (c.phone LIKE ? OR ld.phone LIKE ? OR ld.whatsapp_phone LIKE ? OR ld.alt_phone LIKE ?)))
       ORDER BY c.day DESC, c.id DESC LIMIT ?`,
      [companyId, userId, userId, like, like, like, like, like, byNumber, byNumber, byNumber, byNumber, byNumber, limit],
    );
    return this.shape(companyId, rows, today);
  }

  async countsForRep(companyId: string, userId: string, today = cairoDay()) {
    const rows: any[] = await this.ds.query(
      `SELECT ${STATE_SQL} AS state, ${NEXT_ON_SQL} AS nextOn, u.id AS ownerUserId
       FROM fin_cases c
       LEFT JOIN fin_employees e ON e.company_id = c.company_id AND e.id = c.employee_id
       LEFT JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id
       LEFT JOIN company_memberships om ON om.company_id = c.company_id AND om.user_id = COALESCE(c.followup_user_id, e.user_id, b.booked_by_user_id)
            AND om.role = 'sales' AND om.status = 'active' AND ${liveUserId('om.user_id')}
       LEFT JOIN users u ON u.id = om.user_id
       WHERE c.company_id = ? AND c.arrived = 1 AND ${PENDING_HERS_TO_CHASE} AND (u.id = ? OR e.user_id = ?)
         /* the same rep, asked before the accounts are looked up case by case */
         AND (COALESCE(c.followup_user_id, e.user_id, b.booked_by_user_id) = ? OR e.user_id = ?)`,
      [companyId, userId, userId, userId, userId],
    );
    const out = { pending: 0, due: 0, started: 0, closed: 0 };
    for (const r of rows) {
      const mine = r.ownerUserId === userId;
      if (r.state === 'started') out.started++;
      else if (r.state === 'pending' && mine) { out.pending++; if (r.nextOn <= today) out.due++; }
      else if (r.state === 'closed' && mine) out.closed++;
    }
    return out;
  }

  /** The rep's open cases with no word for [STALE_AFTER_DAYS] days or more: the phone tells the rep to call them. */
  async staleForRep(companyId: string, userId: string, today = cairoDay()) {
    return (await this.listForRep(companyId, userId, 'pending', today, 1000)).filter((c) => c.stale);
  }

  /** The phone showed the «اتصل بـ…» notification for these cases: only the rep's own open ones are marked. */
  async markReminded(companyId: string, userId: string, caseIds: unknown, now = new Date()) {
    const ids = [...new Set((Array.isArray(caseIds) ? caseIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
    let marked = 0;
    for (const id of ids) {
      const c = await this.caseRow(companyId, id);
      if (!c || c.ownerUserId !== userId || c.state !== 'pending') continue;
      await this.ds.query('UPDATE fin_cases SET followup_reminded_at = ? WHERE company_id = ? AND id = ?', [now, companyId, id]);
      marked++;
    }
    return { ok: true, marked };
  }

  // ───────────────────────────── notes and corrections ─────────────────────────────

  /**
   * A note on the case, with no ring behind it: no try is spent and the next ring keeps its day. The rep writes on
   * their own cases (chased by them or credited to them); the dashboard on its team's.
   */
  async addNote(companyId: string, caseId: number, userId: string, text: unknown, opts: { forUserId?: string; scoped?: boolean; teamId?: number | null } = {}) {
    const c = await this.caseRow(companyId, caseId);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    if (opts.forUserId != null && c.ownerUserId !== opts.forUserId && c.creditedUserId !== opts.forUserId) throw new ForbiddenException('الحالة ليست معك');
    if (opts.scoped && !this.inTeam(c, opts.teamId ?? null)) throw new ForbiddenException('الحالة ليست من فريقك');
    const note = str(text, MAX_NOTE);
    if (!note) throw failBad('اكتب الملاحظة');
    await this.ds.query(
      "INSERT INTO fin_case_followups (company_id, case_id, user_id, outcome, note, next_on, evidence, created_at) VALUES (?,?,?,?,?,NULL,'manual',?)",
      [companyId, caseId, userId, NOTE_OUTCOME, note, new Date()],
    );
    return { ok: true, case: await this.caseRow(companyId, caseId) };
  }

  /** The dashboard's correction of a case's visit day and of the day of its next ring. */
  async editCase(companyId: string, caseId: number, body: Record<string, any>, opts: { scoped?: boolean; teamId?: number | null } = {}) {
    const today = cairoDay();
    const c = await this.caseRow(companyId, caseId, today);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    if (opts.scoped && !this.inTeam(c, opts.teamId ?? null)) throw new ForbiddenException('الحالة ليست من فريقك');
    const sets: string[] = [];
    const args: any[] = [];
    if (body?.visitDay !== undefined && body.visitDay !== c.visitDay) {
      const day = str(body.visitDay, 10);
      if (!day || !DAY_RE.test(day) || addDays(day, 0) !== day) throw failBad('تاريخ الزيارة غير صحيح');
      if (day > today) throw failBad('تاريخ الزيارة لا يكون بعد اليوم');
      sets.push('day = ?');
      args.push(day);
    }
    if (body?.nextOn !== undefined && body.nextOn !== c.nextOn) {
      if (c.state !== 'pending') throw failBad('لا موعد مكالمة لحالة بدأت أو أُغلقت');
      const day = str(body.nextOn, 10);
      if (!day || !DAY_RE.test(day) || addDays(day, 0) !== day) throw failBad('تاريخ المكالمة القادمة غير صحيح');
      if (day < today) throw failBad('موعد المكالمة القادمة يكون اليوم أو بعده');
      if (day > addDays(today, MAX_AHEAD_DAYS)) throw failBad(`أبعد موعد مكالمة ${MAX_AHEAD_DAYS} يومًا`);
      sets.push('followup_next_on = ?');
      args.push(day);
    }
    if (sets.length) {
      await this.ds.query(`UPDATE fin_cases SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?`, [...args, companyId, caseId]);
    }
    return { ok: true, case: await this.caseRow(companyId, caseId, today) };
  }

  // ───────────────────────────── "started", said outright ─────────────────────────────

  /**
   * "بدأت الخطة" said outright, with no ring behind it: the rep (or the dashboard) looks the case up and flips it. Off
   * again is allowed - it is the correction - and takes the credit and the day with it.
   */
  async setPlanStarted(companyId: string, caseId: number, on: boolean, byUserId: string, opts: { forUserId?: string; teamId?: number | null; scoped?: boolean; today?: string } = {}) {
    const today = opts.today ?? cairoDay();
    const c = await this.caseRow(companyId, caseId, today);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    if (opts.forUserId != null && c.ownerUserId !== opts.forUserId && c.creditedUserId !== opts.forUserId) throw new ForbiddenException('الحالة ليست معك');
    if (opts.scoped && !this.inTeam(c, opts.teamId ?? null)) throw new ForbiddenException('الحالة ليست من فريقك');
    if (on && !c.planStarted) {
      const twin = await this.finance.startedTwinOf(companyId, { id: c.caseId, case_name: c.caseName, phone: c.phones.join(',') });
      if (twin) throw failBad(this.finance.twinMessage(twin));
    }
    if (on) {
      await this.ds.query(
        'UPDATE fin_cases SET plan_started = 1, plan_started_on = COALESCE(plan_started_on, ?), plan_reported_by = ?, followup_next_on = NULL, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?',
        [today, byUserId, companyId, caseId],
      );
    } else {
      await this.ds.query('UPDATE fin_cases SET plan_started = 0, plan_started_on = NULL, plan_reported_by = NULL, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [companyId, caseId]);
    }
    return { ok: true, case: await this.caseRow(companyId, caseId, today) };
  }

  /** Whether a team lead's team holds the case: the team of whoever chases it, else of the clinic's unit. */
  inTeam(c: ShapedCase, teamId: number | null) {
    if (teamId == null) return false;
    return c.ownerUserId ? c.ownerTeamId === teamId : c.doctorTeamId === teamId;
  }

  // ───────────────────────────── recording a ring ─────────────────────────────

  /** What the rep may do with this case right now, before any evidence is weighed. */
  async checkOutcome(companyId: string, caseId: number, userId: string, body: Record<string, any>, today = cairoDay()) {
    const c = await this.caseRow(companyId, caseId, today);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    if (c.ownerUserId !== userId) throw new ForbiddenException('الحالة ليست معك');
    if (c.state === 'started') throw failBad('بدأت الحالة الخطة بالفعل');
    if (c.state === 'closed') throw failBad('الحالة مغلقة؛ اطلب من رئيس الفريق إعادة فتحها');
    const outcome = String(body?.outcome ?? '');
    if (!(OUTCOMES as readonly string[]).includes(outcome)) throw failBad(`النتيجة لازم تكون واحدة من: ${OUTCOMES.join('، ')}`);
    if (outcome === 'started') {
      const twin = await this.finance.startedTwinOf(companyId, { id: c.caseId, case_name: c.caseName, phone: c.phones.join(',') });
      if (twin) throw failBad(this.finance.twinMessage(twin));
    }
    const note = str(body.note, MAX_NOTE);
    let nextOn: string | null = null;
    if (DATED_OUTCOMES.includes(outcome)) {
      nextOn = str(body.nextOn, 10);
      if (nextOn) {
        if (!DAY_RE.test(nextOn) || addDays(nextOn, 0) !== nextOn) throw failBad('تاريخ المتابعة القادمة غير صحيح');
        if (nextOn <= today) throw failBad('يجب أن تكون المتابعة القادمة بعد اليوم');
        if (nextOn > addDays(today, MAX_AHEAD_DAYS)) throw failBad(`أبعد موعد متابعة ${MAX_AHEAD_DAYS} يومًا`);
      } else nextOn = addDays(today, EVERY_DAYS);
    } else if (outcome === 'no_answer') nextOn = addDays(today, NO_ANSWER_AFTER_DAYS);
    let reason: string | null = null;
    if (outcome === 'not_continuing') {
      reason = String(body.reason ?? '');
      if (!REP_CLOSE_REASONS.includes(reason)) throw failBad('اختر سبب عدم الاستمرار');
      if (reason === 'other' && !note) throw failBad('اكتب السبب في الملاحظة');
    }
    return { case: c, outcome, note, nextOn, reason, guarded: GUARDED_OUTCOMES.includes(outcome) };
  }

  /**
   * Writes a ring that `checkOutcome` passed. One try a day: a second try-outcome on the same Cairo day replaces the
   * first (the correction, and what keeps four taps in a minute from spending the four tries). What was written with the
   * first is not lost with it: it stays on the case as a note, under its writer and time.
   */
  async recordOutcome(companyId: string, checked: Awaited<ReturnType<PlanFollowupService['checkOutcome']>>, userId: string, evidence: string, now = new Date()) {
    const { case: c, outcome, nextOn, reason } = checked;
    const note = checked.note;
    const today = cairoDay(now);
    const [last] = await this.ds.query('SELECT outcome, created_at FROM fin_case_followups WHERE company_id = ? AND case_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', [companyId, c.caseId, userId]);
    if (last && last.outcome === outcome && now.getTime() - new Date(last.created_at).getTime() < DOUBLE_TAP_MS) throw failBad('سُجّلت النتيجة نفسها لهذه الحالة قبل ثوانٍ');
    await this.ds.transaction(async (em) => {
      const [fresh] = await em.query('SELECT followup_reopened_at AS r FROM fin_cases WHERE company_id = ? AND id = ? FOR UPDATE', [companyId, c.caseId]);
      const { start, end } = cairoDayRange(today);
      const sameDay = TRY_OUTCOMES.includes(outcome)
        ? (await em.query(
            `SELECT id, note FROM fin_case_followups WHERE company_id = ? AND case_id = ? AND outcome IN ('will_start', 'undecided', 'no_answer')
               AND created_at >= ? AND created_at < ? AND (? IS NULL OR created_at > ?) ORDER BY id DESC LIMIT 1`,
            [companyId, c.caseId, start, end, fresh?.r ?? null, fresh?.r ?? null],
          ))[0]
        : null;
      const written = String(sameDay?.note ?? '').trim();
      const keepNote = written !== '' && written !== note;
      if (keepNote) await em.query('UPDATE fin_case_followups SET outcome = ?, next_on = NULL WHERE company_id = ? AND id = ?', [NOTE_OUTCOME, companyId, sameDay.id]);
      if (sameDay && !keepNote) {
        await em.query('UPDATE fin_case_followups SET user_id = ?, outcome = ?, note = ?, next_on = ?, evidence = ?, created_at = ? WHERE company_id = ? AND id = ?', [userId, outcome, note, nextOn, evidence, now, companyId, sameDay.id]);
      } else {
        await em.query('INSERT INTO fin_case_followups (company_id, case_id, user_id, outcome, note, next_on, evidence, created_at) VALUES (?,?,?,?,?,?,?,?)', [companyId, c.caseId, userId, outcome, note, nextOn, evidence, now]);
      }
      if (outcome === 'started') {
        await em.query('UPDATE fin_cases SET plan_started = 1, plan_started_on = ?, plan_reported_by = ?, followup_next_on = NULL, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [today, userId, companyId, c.caseId]);
      } else if (outcome === 'not_continuing') {
        await this.closeCase(em, companyId, c.caseId, reason!, now);
      } else {
        const [{ n }] = await em.query(`SELECT ${TRIES_SQL} AS n FROM fin_cases c WHERE c.company_id = ? AND c.id = ?`, [companyId, c.caseId]);
        if (Number(n) >= MAX_TRIES) await this.closeCase(em, companyId, c.caseId, 'tries_exhausted', now);
        else await em.query('UPDATE fin_cases SET followup_next_on = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [nextOn, companyId, c.caseId]);
      }
    });
    return { ok: true, case: await this.caseRow(companyId, c.caseId, today) };
  }

  async closeCase(em: { query: (sql: string, p?: any[]) => Promise<any> }, companyId: string, caseId: number, reason: string, now: Date) {
    await em.query('UPDATE fin_cases SET followup_closed_at = ?, followup_closed_reason = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [now, reason, companyId, caseId]);
  }

  /** The rings on a lead's cases, for the lead's own story. */
  async eventsForLead(companyId: string, leadId: number) {
    const rows: any[] = await this.ds.query(
      `SELECT f.id, f.outcome, f.note, f.next_on AS nextOn, f.created_at AS at, u.name AS byName, c.followup_closed_reason AS closedReason
       FROM fin_case_followups f
       JOIN fin_cases c ON c.company_id = f.company_id AND c.id = f.case_id
       JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id
       LEFT JOIN users u ON u.id = f.user_id
       WHERE f.company_id = ? AND b.lead_id = ? ORDER BY f.id`,
      [companyId, leadId],
    );
    return rows.map((r) => ({ ...r, at: stampOf(r.at), outcomeLabel: OUTCOME_LABELS[r.outcome] || r.outcome }));
  }

  /** The accounts' word on each examined visit, keyed by booking, as the app's examined list shows it. */
  async planByBooking(companyId: string, bookingIds: number[]) {
    const out = new Map<number, Record<string, any>>();
    if (!bookingIds.length) return out;
    const rows: any[] = await this.ds.query(
      `${CASE_SELECT} WHERE c.company_id = ? AND c.arrived = 1 AND c.booking_id IN (${bookingIds.map(() => '?').join(',')})`,
      [companyId, ...bookingIds],
    );
    for (const r of rows) {
      out.set(Number(r.bookingId), {
        caseId: Number(r.caseId), started: Boolean(Number(r.planStarted)), startedOn: r.planStartedOn ?? null,
        reportedByName: r.planReportedByName ?? null, reportedByRole: r.planReportedByRole ?? null,
        closedReason: r.closedReason ?? null, closedReasonLabel: r.closedReason ? CLOSE_REASON_LABELS[r.closedReason] || r.closedReason : null,
        nextOn: r.nextOn ?? null,
      });
    }
    return out;
  }

  /** Brings the accounts up to date (examined bookings become cases) before a list is read. */
  sync(user: TenantPrincipal) { return this.finance.syncCases(tenantScope(user) as string); }
}

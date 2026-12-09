import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as ExcelJS from 'exceljs';
import { DataSource, EntityManager } from 'typeorm';
import { cairoDay, cairoDayOfStamp, cairoMonth, sqlStamp } from '../../common/clock/cairo-clock';
import { toCanonicalPhone } from '../../common/phone/phone';
import { companyWording, CompanyWording } from '../../common/terms/company-wording';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import {
  addFlag, DAY_RE, FLAG_LABELS, MONTH_RE, nameKey, nextMonth, num, phonesOfCase, proratedSalary, round2, SETTING_DEFAULTS, SETTING_KEYS, str,
} from './finance.logic';
import { liveUser } from '../../common/users/live-user';

const stampOf = (v: unknown) => (v ? sqlStamp(new Date(v as any)) : null);
const bool = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true';
/** The month a started case's bonus belongs to: the day the plan started, else the visit. */
const BONUS_MONTH_SQL = 'substr(COALESCE(c.plan_started_on, c.day), 1, 7)';

const CASE_SELECT = `
  SELECT c.id, c.day, c.doctor_id AS doctorId, COALESCE(d.name, c.clinic_name) AS clinicName, c.case_name AS caseName,
         c.phone, c.employee_id AS employeeId, COALESCE(e.name, c.employee_name) AS employeeName,
         c.arrived, c.plan_started AS planStarted, c.plan_started_on AS planStartedOn, c.notes, c.booking_id AS bookingId,
         c.source, c.flags, b.lead_id AS leadId, pr.name AS planReportedByName, c.bonus_paid_at AS bonusPaidAt
  FROM fin_cases c
  LEFT JOIN users pr ON pr.id = c.plan_reported_by
  LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
  LEFT JOIN fin_employees e ON e.company_id = c.company_id AND e.id = c.employee_id
  LEFT JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id`;

/**
 * The accounts: what the company owes its employees, month by month. Salary is prorated by calendar days on the books;
 * the CASE BONUS is automatic (every case that started its plan earns the employee it is credited to the employee's
 * rate, else the default, in the month the plan started); an EXTRA bonus is typed with a reason; paying is a mark on
 * the month's line. Cases arrive from the system (a booking marked examined, one case per booking) or by hand.
 */
@Injectable()
export class FinanceService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private cid(user: TenantPrincipal) { return tenantScope(user) as string; }

  // ───────────────────────────── settings and months ─────────────────────────────

  async settings(companyId: string) {
    const out: Record<string, number> = { ...SETTING_DEFAULTS };
    const rows = await this.ds.getRepository(CompanySetting).find({ where: { company_id: companyId } });
    for (const [name, key] of Object.entries(SETTING_KEYS)) {
      const row = rows.find((r) => r.key === key);
      if (row && row.value !== null && Number.isFinite(Number(row.value))) out[name] = Number(row.value);
    }
    return out as { bonusPerCase: number; badgeBonus: number };
  }

  async setSettings(user: TenantPrincipal, patch: Record<string, any>) {
    const companyId = this.cid(user);
    const repo = this.ds.getRepository(CompanySetting);
    for (const [name, key] of Object.entries(SETTING_KEYS)) {
      if (!(name in patch)) continue;
      const n = num(patch[name]);
      if (n == null || Number.isNaN(n) || n < 0) throw new BadRequestException(`${name} لازم يكون رقم`);
      const row = await repo.findOne({ where: { company_id: companyId, key } });
      await repo.save(row ? Object.assign(row, { value: String(n) }) : repo.create({ company_id: companyId, key, value: String(n) }));
    }
    return { settings: await this.settings(companyId), flagLabels: await this.flagLabels(companyId) };
  }

  /** The flag names in the company's own words. */
  async flagLabels(companyId: string) {
    const w = await companyWording(this.ds, companyId);
    return { ...FLAG_LABELS, unknown_clinic: `${w.unit} غير مسجّل في النظام`, attendance_cleared: `أُلغي ${w.visit}` };
  }

  /** The company's own words. */
  private wording(companyId: string) { return companyWording(this.ds, companyId); }

  /** The month the company's accounts start: the month it joined. */
  private async booksFrom(companyId: string) {
    const [c] = await this.ds.query('SELECT created_at FROM companies WHERE id = ?', [companyId]);
    return c?.created_at ? cairoMonth(new Date(c.created_at)) : cairoMonth();
  }
  private async bookMonths(companyId: string) {
    const from = await this.booksFrom(companyId);
    const current = cairoMonth();
    const out: string[] = [];
    for (let m = from; m <= current; m = nextMonth(m)) out.push(m);
    if (!out.length) out.push(current);
    return out.reverse();
  }
  /** A month from the query, never one before the accounts start. */
  private async bookMonth(companyId: string, value: unknown) {
    const m = MONTH_RE.test(String(value || '')) ? String(value) : cairoMonth();
    const from = await this.booksFrom(companyId);
    return m < from ? from : m;
  }

  // ───────────────────────────── sync from bookings ─────────────────────────────

  /** The employee row of a rep, made on the spot (salary blank, noted) when they have none. */
  private async employeeForUser(em: EntityManager, companyId: string, userId: string | null) {
    if (!userId) return null;
    const [existing] = await em.query('SELECT id FROM fin_employees WHERE company_id = ? AND user_id = ?', [companyId, userId]);
    if (existing) return Number(existing.id);
    const [m] = await em.query(
      "SELECT u.name, cm.created_at FROM company_memberships cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.user_id = ? AND cm.role = 'sales'",
      [companyId, userId],
    );
    if (!m) return null;
    const res: any = await em.query(
      "INSERT INTO fin_employees (company_id, user_id, name, salary, joined_on, status, notes) VALUES (?,?,?,NULL,?,'active',?)",
      [companyId, userId, m.name, cairoDayOfStamp(m.created_at), 'أُضيف تلقائيًا من أول حالة؛ أكمل الراتب وتاريخ الانضمام'],
    );
    return Number(res.insertId);
  }

  /**
   * Every booking marked examined becomes a case, once; one whose examination was withdrawn keeps its row but drops out
   * of every count (arrived = 0, flagged), and comes back if the examination is restored. The case's name follows the
   * booking. Repeat visits of one person are settled so only one is chased.
   */
  async syncCases(companyId: string) {
    return this.ds.transaction(async (em) => {
      const examined: any[] = await em.query(
        `SELECT b.id, b.scheduled_for, b.case_name, b.booked_by_user_id, l.name AS lead_name, l.phone, COALESCE(l.doctor_id, c.doctor_id) AS doctor_id
         FROM bookings b
         JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
         LEFT JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
         WHERE b.company_id = ? AND b.status = 'examined'
           AND NOT EXISTS (SELECT 1 FROM fin_cases f WHERE f.company_id = b.company_id AND f.booking_id = b.id)`,
        [companyId],
      );
      let added = 0;
      for (const b of examined) {
        const employeeId = await this.employeeForUser(em, companyId, b.booked_by_user_id);
        await em.query(
          "INSERT INTO fin_cases (company_id, day, doctor_id, case_name, phone, employee_id, arrived, plan_started, booking_id, source) VALUES (?,?,?,?,?,?,1,0,?,'system')",
          [companyId, cairoDayOfStamp(b.scheduled_for), b.doctor_id ?? null, b.case_name || b.lead_name, b.phone, employeeId, b.id],
        );
        added++;
      }
      const cleared: any = await em.query(
        `UPDATE fin_cases f SET f.arrived = 0, f.flags = 'attendance_cleared', f.updated_at = CURRENT_TIMESTAMP(3)
         WHERE f.company_id = ? AND f.source = 'system' AND f.arrived = 1
           AND f.booking_id IN (SELECT id FROM bookings b WHERE b.company_id = f.company_id AND b.status <> 'examined')`,
        [companyId],
      );
      await em.query(
        `UPDATE fin_cases f SET f.arrived = 1, f.flags = NULL, f.updated_at = CURRENT_TIMESTAMP(3)
         WHERE f.company_id = ? AND f.source = 'system' AND f.arrived = 0 AND f.flags = 'attendance_cleared'
           AND f.booking_id IN (SELECT id FROM bookings b WHERE b.company_id = f.company_id AND b.status = 'examined')`,
        [companyId],
      );
      await em.query(
        `UPDATE fin_cases f
         JOIN bookings b ON b.company_id = f.company_id AND b.id = f.booking_id
         JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
         SET f.case_name = COALESCE(b.case_name, l.name)
         WHERE f.company_id = ? AND f.source = 'system'`,
        [companyId],
      );
      const settled = await this.settleRepeatVisits(em, companyId);
      return { added, cleared: Number(cleared.affectedRows ?? cleared.changedRows ?? 0), settled };
    });
  }

  /**
   * One person, one chase. The same number AND the same name is one person (a mother's number booking two children is
   * two). Once any of one person's cases has started, the others stop being chased; while none has, only the latest
   * visit is. It closes the chase only - a start and its bonus are never touched - and a case reopened by hand stays.
   */
  private async settleRepeatVisits(em: EntityManager, companyId: string, now = new Date()) {
    const rows: any[] = await em.query(
      'SELECT id, day, case_name, phone, plan_started, followup_closed_at, followup_reopened_at FROM fin_cases WHERE company_id = ? AND arrived = 1',
      [companyId],
    );
    const people = new Map<string, any[]>();
    for (const r of rows) {
      const name = nameKey(r.case_name);
      if (!name) continue;
      for (const p of phonesOfCase(r.phone)) {
        const key = `${p}|${name}`;
        if (!people.has(key)) people.set(key, []);
        people.get(key)!.push(r);
      }
    }
    let closed = 0;
    const done = new Set<number>();
    const close = async (id: number, reason: string) => {
      const res: any = await em.query(
        'UPDATE fin_cases SET followup_closed_at = ?, followup_closed_reason = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ? AND followup_closed_at IS NULL AND plan_started = 0',
        [now, reason, companyId, id],
      );
      closed += Number(res.affectedRows ?? 0);
      done.add(id);
    };
    for (const group of people.values()) {
      if (group.length < 2) continue;
      const started = group.some((r) => r.plan_started);
      const pending = group.filter((r) => !r.plan_started && !r.followup_closed_at && !r.followup_reopened_at && !done.has(Number(r.id)));
      if (!pending.length) continue;
      if (started) { for (const r of pending) await close(Number(r.id), 'twin_started'); continue; }
      const open = group.filter((r) => !r.plan_started && !r.followup_closed_at);
      const latest = open.reduce((a, b) => (b.day > a.day || (b.day === a.day && Number(b.id) > Number(a.id)) ? b : a), open[0]);
      for (const r of pending) if (Number(r.id) !== Number(latest.id)) await close(Number(r.id), 'twin_newer');
    }
    return closed;
  }

  /** The other case of the same person that already started its plan (same name and one of the same numbers), if any. */
  async startedTwinOf(companyId: string, row: { id?: number | null; case_name: string | null; phone: string | null }) {
    const name = nameKey(row.case_name);
    const phones = phonesOfCase(row.phone);
    if (!name || !phones.length) return null;
    const others: any[] = await this.ds.query(
      `SELECT c.id, c.day, c.case_name, c.phone, c.plan_started_on, COALESCE(d.name, c.clinic_name) AS clinic
       FROM fin_cases c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
       WHERE c.company_id = ? AND c.arrived = 1 AND c.plan_started = 1 AND c.id <> ?`,
      [companyId, row.id ?? -1],
    );
    return others.find((o) => nameKey(o.case_name) === name && phonesOfCase(o.phone).some((p) => phones.includes(p))) ?? null;
  }
  twinMessage(t: any, w?: CompanyWording) {
    return `بدأت هذه الحالة ${w?.plan ?? 'الخطة'} سابقًا في زيارة أخرى (${t.clinic || ''} - ${t.plan_started_on || t.day})، ولن تُحسب مرتين`;
  }

  // ───────────────────────────── employees ─────────────────────────────

  private async employeeRows(companyId: string) {
    const rows: any[] = await this.ds.query(
      `SELECT e.id, e.user_id AS userId, e.name, e.salary, e.joined_on AS joinedOn, e.left_on AS leftOn, e.status,
              e.group_name AS groupName, e.bonus_per_case AS bonusPerCase, e.notes
       FROM fin_employees e WHERE e.company_id = ? ORDER BY e.status = 'active' DESC, e.name`,
      [companyId],
    );
    return rows.map((r) => ({ ...r, id: Number(r.id), salary: r.salary === null ? null : Number(r.salary), bonusPerCase: r.bonusPerCase === null ? null : Number(r.bonusPerCase) }));
  }

  async employees(user: TenantPrincipal) {
    const companyId = this.cid(user);
    await this.syncCases(companyId);
    const unlinked: any[] = await this.ds.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')} AND NOT EXISTS (SELECT 1 FROM fin_employees e WHERE e.company_id = cm.company_id AND e.user_id = cm.user_id) ORDER BY u.name`,
      [companyId],
    );
    const settings = await this.settings(companyId);
    const startedNow = new Map<number, number>();
    for (const c of await this.bonusCases(companyId, cairoMonth())) if (c.employeeId != null) startedNow.set(c.employeeId, (startedNow.get(c.employeeId) || 0) + 1);
    const used = new Set((await this.ds.query('SELECT DISTINCT employee_id AS id FROM fin_cases WHERE company_id = ? AND employee_id IS NOT NULL', [companyId])).map((r: any) => Number(r.id)));
    // the units each employee works: the rep's linked units (user_doctors), and any unit a case of theirs came from
    const unitsOf = new Map<number, Set<number>>();
    const addUnit = (emp: number, doc: number) => { if (!unitsOf.has(emp)) unitsOf.set(emp, new Set()); unitsOf.get(emp)!.add(doc); };
    for (const r of await this.ds.query(
      `SELECT e.id AS emp, ud.doctor_id AS doc FROM fin_employees e JOIN user_doctors ud ON ud.company_id = e.company_id AND ud.user_id = e.user_id
       WHERE e.company_id = ? AND ud.doctor_id IS NOT NULL
       UNION SELECT c.employee_id AS emp, c.doctor_id AS doc FROM fin_cases c WHERE c.company_id = ? AND c.employee_id IS NOT NULL AND c.doctor_id IS NOT NULL`,
      [companyId, companyId],
    )) addUnit(Number(r.emp), Number(r.doc));
    // stopped staff (finance record not active, or their account stopped) are left out of the employee filter
    const stopped = new Set((await this.ds.query(
      `SELECT e.id FROM fin_employees e JOIN users u ON u.id = e.user_id WHERE e.company_id = ? AND NOT ${liveUser('u')}`, [companyId],
    )).map((r: any) => Number(r.id)));
    const employees = (await this.employeeRows(companyId)).filter((e) => e.status === 'active' && !stopped.has(e.id)).map((e) => ({
      ...e, bonus: e.bonusPerCase ?? settings.bonusPerCase, planStartedThisMonth: startedNow.get(e.id) || 0, deletable: !used.has(e.id), needsData: e.salary == null || !e.joinedOn,
      doctorIds: [...(unitsOf.get(e.id) ?? [])],
    }));
    return { employees, unlinkedUsers: unlinked, settings };
  }

  private async employeeBody(companyId: string, b: Record<string, any>) {
    const name = str(b.name, 100);
    if (!name) throw new BadRequestException('الاسم مطلوب');
    const salary = num(b.salary);
    const bonus = num(b.bonusPerCase);
    if (Number.isNaN(salary) || (salary != null && salary < 0)) throw new BadRequestException('الراتب لازم يكون رقم');
    if (Number.isNaN(bonus) || (bonus != null && bonus < 0)) throw new BadRequestException('بونص الحالة لازم يكون رقم');
    const joinedOn = str(b.joinedOn, 10);
    const leftOn = str(b.leftOn, 10);
    if (joinedOn && !DAY_RE.test(joinedOn)) throw new BadRequestException('تاريخ الانضمام غلط');
    if (leftOn && !DAY_RE.test(leftOn)) throw new BadRequestException('تاريخ الترك غلط');
    const userId = b.userId ? String(b.userId) : null;
    if (userId) {
      const [m] = await this.ds.query("SELECT 1 AS ok FROM company_memberships WHERE company_id = ? AND user_id = ? AND role = 'sales'", [companyId, userId]);
      if (!m) throw new BadRequestException('الموظف غير موجود في النظام');
    }
    return { name, salary, bonus, joinedOn, leftOn, status: b.status === 'stopped' ? 'stopped' : 'active', userId, groupName: str(b.groupName, 60), notes: str(b.notes, 500) };
  }

  /** Cases that carried only a name attach once an employee of that name exists. */
  private attachNamedCases(companyId: string, id: number, name: string) {
    return this.ds.query('UPDATE fin_cases SET employee_id = ?, employee_name = NULL, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND employee_id IS NULL AND employee_name = ?', [id, companyId, name]);
  }

  async createEmployee(user: TenantPrincipal, body: Record<string, any>) {
    const companyId = this.cid(user);
    const v = await this.employeeBody(companyId, body);
    if (v.userId && (await this.ds.query('SELECT 1 FROM fin_employees WHERE company_id = ? AND user_id = ?', [companyId, v.userId])).length) throw new BadRequestException('هذا الحساب مرتبط بموظف آخر');
    const res: any = await this.ds.query(
      'INSERT INTO fin_employees (company_id, user_id, name, salary, joined_on, left_on, status, group_name, bonus_per_case, notes) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [companyId, v.userId, v.name, v.salary, v.joinedOn, v.leftOn, v.status, v.groupName, v.bonus, v.notes],
    );
    const id = Number(res.insertId);
    await this.attachNamedCases(companyId, id, v.name);
    return { employee: (await this.employeeRows(companyId)).find((e) => e.id === id) };
  }

  async updateEmployee(user: TenantPrincipal, id: number, body: Record<string, any>) {
    const companyId = this.cid(user);
    const [existing] = await this.ds.query('SELECT * FROM fin_employees WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!existing) throw new NotFoundException('الموظف غير موجود');
    const v = await this.employeeBody(companyId, {
      name: existing.name, salary: existing.salary, joinedOn: existing.joined_on, leftOn: existing.left_on, status: existing.status, userId: existing.user_id,
      groupName: existing.group_name, bonusPerCase: existing.bonus_per_case, notes: existing.notes, ...body,
    });
    if (v.userId && (await this.ds.query('SELECT 1 FROM fin_employees WHERE company_id = ? AND user_id = ? AND id <> ?', [companyId, v.userId, id])).length) throw new BadRequestException('هذا الحساب مرتبط بموظف آخر');
    await this.ds.query(
      'UPDATE fin_employees SET user_id = ?, name = ?, salary = ?, joined_on = ?, left_on = ?, status = ?, group_name = ?, bonus_per_case = ?, notes = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?',
      [v.userId, v.name, v.salary, v.joinedOn, v.leftOn, v.status, v.groupName, v.bonus, v.notes, companyId, id],
    );
    await this.attachNamedCases(companyId, id, v.name);
    return { employee: (await this.employeeRows(companyId)).find((e) => e.id === id) };
  }

  async deleteEmployee(user: TenantPrincipal, id: number) {
    const companyId = this.cid(user);
    if (!(await this.ds.query('SELECT 1 FROM fin_employees WHERE company_id = ? AND id = ?', [companyId, id])).length) throw new NotFoundException('الموظف غير موجود');
    const [{ n }] = await this.ds.query('SELECT COUNT(*) AS n FROM fin_cases WHERE company_id = ? AND employee_id = ?', [companyId, id]);
    if (Number(n)) throw new BadRequestException('للموظف حالات مسجّلة؛ أوقفه بدلًا من حذفه');
    await this.ds.query('DELETE FROM fin_payroll WHERE company_id = ? AND employee_id = ?', [companyId, id]);
    await this.ds.query('DELETE FROM fin_employees WHERE company_id = ? AND id = ?', [companyId, id]);
    return { ok: true };
  }

  // ───────────────────────────── the month ─────────────────────────────

  /** The cases that earn a bonus in `month`, each with who it is credited to. */
  async bonusCases(companyId: string, month: string) {
    const rows: any[] = await this.ds.query(
      `SELECT c.id, c.employee_id AS employeeId, COALESCE(e.name, c.employee_name) AS employeeName, c.case_name AS caseName, c.phone,
              COALESCE(d.name, c.clinic_name) AS clinicName, c.day AS visitDay, COALESCE(c.plan_started_on, c.day) AS planStartedOn,
              pr.name AS reportedByName, c.bonus_paid_at AS bonusPaidAt
       FROM fin_cases c
       LEFT JOIN fin_employees e ON e.company_id = c.company_id AND e.id = c.employee_id
       LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
       LEFT JOIN users pr ON pr.id = c.plan_reported_by
       WHERE c.company_id = ? AND c.arrived = 1 AND c.plan_started = 1 AND ${BONUS_MONTH_SQL} = ?
       ORDER BY planStartedOn, c.id`,
      [companyId, month],
    );
    return rows.map((r) => ({ ...r, id: Number(r.id), employeeId: r.employeeId === null ? null : Number(r.employeeId), bonusPaidAt: stampOf(r.bonusPaidAt) }));
  }

  /** One line per employee on the books that month or with a bonus in it. */
  async payrollLines(companyId: string, month: string) {
    const settings = await this.settings(companyId);
    const overrides = new Map<number, any>((await this.ds.query('SELECT * FROM fin_payroll WHERE company_id = ? AND month = ?', [companyId, month])).map((r: any) => [Number(r.employee_id), r]));
    const started = new Map<number, any[]>();
    for (const c of await this.bonusCases(companyId, month)) {
      if (c.employeeId == null) continue;
      started.set(c.employeeId, [...(started.get(c.employeeId) ?? []), c]);
    }
    const lines = [];
    for (const e of await this.employeeRows(companyId)) {
      const pro = proratedSalary({ salary: e.salary, joined_on: e.joinedOn, left_on: e.leftOn }, month);
      const o = overrides.get(e.id);
      const cases = started.get(e.id) ?? [];
      const extra = o ? Number(o.extra_bonus) || 0 : 0;
      const hasActivity = cases.length > 0 || Boolean(o && (extra || o.note));
      if (pro.days === 0 && !hasActivity) continue;
      // a stopped employee with no leaving date recorded: only months they earned something in
      if (e.status !== 'active' && !e.leftOn && !hasActivity) continue;
      const rate = e.bonusPerCase ?? settings.bonusPerCase;
      const caseBonus = round2(cases.length * rate);
      lines.push({
        employeeId: e.id, name: e.name, status: e.status, salary: e.salary, joinedOn: e.joinedOn, leftOn: e.leftOn,
        workDays: pro.days, monthDays: pro.total, salaryDue: pro.salary,
        planStarted: cases.length, casesBonusPaid: cases.filter((c) => c.bonusPaidAt).length, bonusRate: rate, caseBonus,
        cases: cases.map((c) => ({ id: c.id, caseName: c.caseName, phone: c.phone, clinicName: c.clinicName, visitDay: c.visitDay, planStartedOn: c.planStartedOn, reportedByName: c.reportedByName, bonusPaidAt: c.bonusPaidAt })),
        extraBonus: extra, extraNote: o ? o.extra_note : null,
        bonusTotal: round2(caseBonus + extra), total: round2(pro.salary + caseBonus + extra),
        salaryPaidAt: o ? stampOf(o.salary_paid_at) : null, bonusPaidAt: o ? stampOf(o.bonus_paid_at) : null, note: o ? o.note : null,
        needsData: e.salary == null || !e.joinedOn,
      });
    }
    return lines;
  }

  /** The month's totals, and the started cases that earn nobody a bonus because nobody is on them. */
  async monthTotals(companyId: string, month: string, lines?: Awaited<ReturnType<FinanceService['payrollLines']>>) {
    const l = lines ?? (await this.payrollLines(companyId, month));
    const sum = (f: (x: (typeof l)[number]) => number) => round2(l.reduce((s, x) => s + f(x), 0));
    const salaries = sum((x) => x.salaryDue);
    const caseBonuses = sum((x) => x.caseBonus);
    const extraBonuses = sum((x) => x.extraBonus);
    const paid = sum((x) => (x.salaryPaidAt ? x.salaryDue : 0) + (x.bonusPaidAt ? x.bonusTotal : 0));
    const total = round2(salaries + caseBonuses + extraBonuses);
    return {
      month, salaries, caseBonuses, extraBonuses, total, paid, remaining: round2(total - paid),
      planStarted: l.reduce((s, x) => s + x.planStarted, 0),
      unassignedStarted: (await this.bonusCases(companyId, month)).filter((c) => c.employeeId == null).length,
    };
  }

  async payroll(user: TenantPrincipal, monthRaw?: string) {
    const companyId = this.cid(user);
    await this.syncCases(companyId);
    const month = await this.bookMonth(companyId, monthRaw);
    const lines = await this.payrollLines(companyId, month);
    const clinics = (await this.ds.query('SELECT id AS doctorId, name FROM doctors WHERE company_id = ? ORDER BY active DESC, name', [companyId])).map((c: any) => ({ doctorId: Number(c.doctorId), name: c.name }));
    return {
      month, months: await this.bookMonths(companyId), payroll: lines, totals: await this.monthTotals(companyId, month, lines),
      settings: await this.settings(companyId), employees: await this.employeeRows(companyId), clinics,
    };
  }

  async setPayroll(user: TenantPrincipal, b: Record<string, any>) {
    const companyId = this.cid(user);
    const month = str(b.month, 7);
    if (!month || !MONTH_RE.test(month)) throw new BadRequestException('الشهر مطلوب بصيغة سنة-شهر');
    if (month < (await this.booksFrom(companyId))) throw new BadRequestException('هذا الشهر قبل بداية الحسابات');
    const employeeId = num(b.employeeId);
    if (!employeeId || Number.isNaN(employeeId) || !(await this.ds.query('SELECT 1 FROM fin_employees WHERE company_id = ? AND id = ?', [companyId, employeeId])).length) throw new BadRequestException('الموظف غير موجود');
    let extraBonus: number | undefined;
    if ('extraBonus' in b) {
      extraBonus = num(b.extraBonus) ?? 0;
      if (Number.isNaN(extraBonus) || extraBonus < 0) throw new BadRequestException('البونص الإضافي لازم يكون رقم');
    }
    const [existing] = await this.ds.query('SELECT * FROM fin_payroll WHERE company_id = ? AND month = ? AND employee_id = ?', [companyId, month, employeeId]);
    const now = new Date();
    const mark = (flag: unknown, was: unknown) => (flag === undefined ? (was ?? null) : flag ? (was ?? now) : null);
    const next = {
      extra_bonus: extraBonus === undefined ? Number(existing?.extra_bonus ?? 0) : extraBonus,
      extra_note: 'extraNote' in b ? str(b.extraNote, 200) : (existing?.extra_note ?? null),
      salary_paid_at: mark('salaryPaid' in b ? bool(b.salaryPaid) : undefined, existing?.salary_paid_at),
      bonus_paid_at: mark('bonusPaid' in b ? bool(b.bonusPaid) : undefined, existing?.bonus_paid_at),
      note: 'note' in b ? str(b.note, 300) : (existing?.note ?? null),
    };
    await this.ds.query(
      `INSERT INTO fin_payroll (company_id, month, employee_id, extra_bonus, extra_note, salary_paid_at, bonus_paid_at, note) VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE extra_bonus = VALUES(extra_bonus), extra_note = VALUES(extra_note), salary_paid_at = VALUES(salary_paid_at), bonus_paid_at = VALUES(bonus_paid_at), note = VALUES(note), updated_at = CURRENT_TIMESTAMP(3)`,
      [companyId, month, employeeId, next.extra_bonus, next.extra_note, next.salary_paid_at, next.bonus_paid_at, next.note],
    );
    const lines = await this.payrollLines(companyId, month);
    return { month, payroll: lines, totals: await this.monthTotals(companyId, month, lines) };
  }

  // ───────────────────────────── cases ─────────────────────────────

  private mapCase(r: any) {
    return { ...r, id: Number(r.id), doctorId: r.doctorId === null ? null : Number(r.doctorId), employeeId: r.employeeId === null ? null : Number(r.employeeId), arrived: Boolean(Number(r.arrived)), planStarted: Boolean(Number(r.planStarted)), bookingId: r.bookingId === null ? null : Number(r.bookingId), leadId: r.leadId === null ? null : Number(r.leadId), bonusPaidAt: stampOf(r.bonusPaidAt) };
  }
  private async caseById(companyId: string, id: number) {
    const [r] = await this.ds.query(`${CASE_SELECT} WHERE c.company_id = ? AND c.id = ?`, [companyId, id]);
    return r ? this.mapCase(r) : null;
  }

  /**
   * The month narrows to the cases that matter to it - examined in it, or started in it (that is where their bonus
   * lands). A search looks through every case, whatever month it came from.
   */
  private caseFilter(companyId: string, q: Record<string, any>) {
    const where = ['c.company_id = ?'];
    const args: any[] = [companyId];
    const text = str(q.q, 60);
    if (MONTH_RE.test(String(q.month || '')) && !text) {
      where.push(`(substr(c.day, 1, 7) = ? OR (c.plan_started = 1 AND ${BONUS_MONTH_SQL} = ?))`);
      args.push(String(q.month), String(q.month));
    }
    if (q.doctorId) { where.push('c.doctor_id = ?'); args.push(Number(q.doctorId)); }
    if (q.employeeId) { where.push('c.employee_id = ?'); args.push(Number(q.employeeId)); }
    if (q.plan === '1' || q.plan === '0') { where.push('c.plan_started = ?'); args.push(Number(q.plan)); }
    if (q.flagged === '1') where.push("c.flags IS NOT NULL AND c.flags <> ''");
    if (text) {
      where.push('(c.case_name LIKE ? OR c.phone LIKE ? OR c.clinic_name LIKE ? OR c.notes LIKE ? OR d.name LIKE ?)');
      const like = `%${text}%`;
      args.push(like, like, like, like, like);
    }
    return { where: `WHERE ${where.join(' AND ')}`, args };
  }

  async cases(user: TenantPrincipal, q: Record<string, any>) {
    const companyId = this.cid(user);
    await this.syncCases(companyId);
    const f = this.caseFilter(companyId, q);
    const rows: any[] = await this.ds.query(`${CASE_SELECT} ${f.where} ORDER BY c.day DESC, c.id DESC LIMIT 2000`, f.args);
    return { cases: rows.map((r) => this.mapCase(r)), flagLabels: await this.flagLabels(companyId) };
  }

  async caseOne(user: TenantPrincipal, id: number) {
    const c = await this.caseById(this.cid(user), id);
    if (!c) throw new NotFoundException('الحالة غير موجودة');
    return { case: c };
  }

  private async caseBody(companyId: string, b: Record<string, any>) {
    const day = str(b.day, 10);
    if (!day || !DAY_RE.test(day)) throw new BadRequestException('التاريخ مطلوب بصيغة سنة-شهر-يوم');
    let doctorId = num(b.doctorId);
    if (Number.isNaN(doctorId) || !doctorId) doctorId = null;
    const w = await this.wording(companyId);
    if (doctorId && !(await this.ds.query('SELECT 1 FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId])).length) throw new BadRequestException(`${w.unit} غير موجود`);
    let employeeId = num(b.employeeId);
    if (Number.isNaN(employeeId) || !employeeId) employeeId = null;
    if (employeeId && !(await this.ds.query('SELECT 1 FROM fin_employees WHERE company_id = ? AND id = ?', [companyId, employeeId])).length) throw new BadRequestException('الموظف غير موجود');
    const rawPhone = str(b.phone, 40);
    const planStartedOn = str(b.planStartedOn, 10);
    if (planStartedOn && !DAY_RE.test(planStartedOn)) throw new BadRequestException(`تاريخ بداية ${w.plan} غلط`);
    const planStarted = bool(b.planStarted);
    return {
      w, day, doctorId, clinicName: doctorId ? null : str(b.clinicName, 120), caseName: str(b.caseName, 200),
      phone: rawPhone ? toCanonicalPhone(rawPhone) || rawPhone : null,
      employeeId, employeeName: employeeId ? null : str(b.employeeName, 100),
      arrived: b.arrived === undefined || b.arrived === null ? true : bool(b.arrived), planStarted,
      planStartedOn: planStarted ? planStartedOn || cairoDay() : null, notes: str(b.notes, 500),
    };
  }

  async createCase(user: TenantPrincipal, body: Record<string, any>) {
    const companyId = this.cid(user);
    const v = await this.caseBody(companyId, body);
    if (!v.doctorId && !v.clinicName) throw new BadRequestException(`اختار ${v.w.unit}`);
    if (v.planStarted && v.arrived) {
      const twin = await this.startedTwinOf(companyId, { case_name: v.caseName, phone: v.phone });
      if (twin) throw new BadRequestException(this.twinMessage(twin, v.w));
    }
    const res: any = await this.ds.query(
      `INSERT INTO fin_cases (company_id, day, doctor_id, clinic_name, case_name, phone, employee_id, employee_name, arrived, plan_started, plan_started_on, notes, source, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'manual',?)`,
      [companyId, v.day, v.doctorId, v.clinicName, v.caseName, v.phone, v.employeeId, v.employeeName, v.arrived ? 1 : 0, v.planStarted ? 1 : 0, v.planStartedOn, v.notes, user.id],
    );
    return { case: await this.caseById(companyId, Number(res.insertId)) };
  }

  async updateCase(user: TenantPrincipal, id: number, b: Record<string, any>) {
    const companyId = this.cid(user);
    const [existing] = await this.ds.query('SELECT * FROM fin_cases WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!existing) throw new NotFoundException('الحالة غير موجودة');
    const keys = Object.keys(b);
    // "تم دفع بونص الحالة": the case's own bonus handed over, or taken back
    if (keys.length === 1 && 'bonusPaid' in b) {
      const paid = bool(b.bonusPaid);
      if (paid && !(existing.plan_started && existing.arrived)) throw new BadRequestException(`لم تبدأ هذه الحالة ${(await this.wording(companyId)).plan}، فلا يُستحق عليها بونص`);
      await this.ds.query('UPDATE fin_cases SET bonus_paid_at = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [paid ? existing.bonus_paid_at || new Date() : null, companyId, id]);
      return { case: await this.caseById(companyId, id) };
    }
    // the quick toggle from the list: started today unless it already had a day
    if (keys.length === 1 && 'planStarted' in b) {
      const on = bool(b.planStarted);
      if (on && !existing.plan_started) {
        const twin = await this.startedTwinOf(companyId, existing);
        if (twin) throw new BadRequestException(this.twinMessage(twin, await this.wording(companyId)));
      }
      await this.ds.query(
        'UPDATE fin_cases SET plan_started = ?, plan_started_on = ?, plan_reported_by = CASE WHEN ? = 1 THEN plan_reported_by ELSE NULL END, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?',
        [on ? 1 : 0, on ? existing.plan_started_on || cairoDay() : null, on ? 1 : 0, companyId, id],
      );
      return { case: await this.caseById(companyId, id) };
    }
    const v = await this.caseBody(companyId, {
      day: existing.day, doctorId: existing.doctor_id, clinicName: existing.clinic_name, caseName: existing.case_name, phone: existing.phone,
      employeeId: existing.employee_id, employeeName: existing.employee_name, arrived: existing.arrived, planStarted: existing.plan_started,
      planStartedOn: existing.plan_started_on, notes: existing.notes, ...b,
    });
    if (v.planStarted && !existing.plan_started) {
      const twin = await this.startedTwinOf(companyId, { id, case_name: v.caseName ?? existing.case_name, phone: v.phone ?? existing.phone });
      if (twin) throw new BadRequestException(this.twinMessage(twin, v.w));
    }
    if (existing.source === 'system') {
      // the booking owns the day, the clinic, the name and the phone; only the start, who it is credited to, and the note are changeable here
      await this.ds.query('UPDATE fin_cases SET employee_id = ?, plan_started = ?, plan_started_on = ?, notes = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [v.employeeId, v.planStarted ? 1 : 0, v.planStartedOn, v.notes, companyId, id]);
    } else {
      await this.ds.query(
        `UPDATE fin_cases SET day = ?, doctor_id = ?, clinic_name = ?, case_name = ?, phone = ?, employee_id = ?, employee_name = ?, arrived = ?, plan_started = ?, plan_started_on = ?, notes = ?, flags = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE company_id = ? AND id = ?`,
        [v.day, v.doctorId, v.clinicName, v.caseName, v.phone, v.employeeId, v.employeeName, v.arrived ? 1 : 0, v.planStarted ? 1 : 0, v.planStartedOn, v.notes, b.clearFlags ? null : existing.flags, companyId, id],
      );
    }
    return { case: await this.caseById(companyId, id) };
  }

  async deleteCase(user: TenantPrincipal, id: number) {
    const companyId = this.cid(user);
    const [existing] = await this.ds.query('SELECT source FROM fin_cases WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!existing) throw new NotFoundException('الحالة غير موجودة');
    if (existing.source === 'system') { const w = await this.wording(companyId); throw new BadRequestException(`هذه الحالة من حجز في النظام؛ ألغِ ${w.visit} من ${w.bookings} وستخرج من الحساب تلقائيًا`); }
    await this.ds.query('DELETE FROM fin_case_followups WHERE company_id = ? AND case_id = ?', [companyId, id]);
    await this.ds.query('DELETE FROM fin_cases WHERE company_id = ? AND id = ?', [companyId, id]);
    return { ok: true };
  }

  sync(user: TenantPrincipal) { return this.syncCases(this.cid(user)); }

  // ───────────────────────────── export ─────────────────────────────

  async export(user: TenantPrincipal, kind: string, monthRaw?: string): Promise<{ file: Buffer; name: string }> {
    const companyId = this.cid(user);
    const month = await this.bookMonth(companyId, monthRaw);
    const w = await this.wording(companyId);
    let rows: Record<string, unknown>[];
    let sheetName: string;
    if (kind === 'cases') {
      const f = this.caseFilter(companyId, { month });
      const found: any[] = await this.ds.query(`${CASE_SELECT} ${f.where} ORDER BY c.day, c.id`, f.args);
      rows = found.map((r) => this.mapCase(r)).map((c) => ({
        [`تاريخ ${w.visit}`]: c.day, [w.unit]: c.clinicName || '', 'اسم الحالة': c.caseName || '', 'رقم الهاتف': c.phone || '', الموظف: c.employeeName || '',
        [`بدأت ${w.plan}؟`]: c.planStarted ? 'نعم' : 'لا', [`بداية ${w.plan}`]: c.planStartedOn || '', 'دُفع بونص الحالة؟': c.bonusPaidAt ? 'نعم' : 'لا', الملاحظات: c.notes || '',
      }));
      sheetName = 'Cases';
    } else if (kind === 'payroll') {
      rows = (await this.payrollLines(companyId, month)).map((l) => ({
        الشهر: month, الموظف: l.name, 'الراتب الثابت': l.salary ?? '', 'تاريخ الانضمام': l.joinedOn || '', 'أيام العمل': l.workDays, 'أيام الشهر': l.monthDays,
        'الراتب المستحق': l.salaryDue, [`حالات بدأت ${w.plan}`]: l.planStarted, 'بونص الحالة': l.bonusRate, 'بونص الحالات': l.caseBonus, 'بونص إضافي': l.extraBonus,
        'سبب البونص الإضافي': l.extraNote || '', الإجمالي: l.total, 'قُبض الراتب؟': l.salaryPaidAt ? 'نعم' : 'لا', 'قُبض البونص؟': l.bonusPaidAt ? 'نعم' : 'لا', ملاحظات: l.note || '',
      }));
      sheetName = 'Payroll';
    } else throw new BadRequestException('نوع التصدير غلط');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(sheetName, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    const heads = Object.keys(rows[0] ?? { الشهر: '' });
    ws.columns = heads.map((header) => ({ header, width: 18 }));
    ws.getRow(1).font = { bold: true };
    for (const r of rows) ws.addRow(heads.map((h) => r[h] ?? ''));
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), name: `${sheetName.toLowerCase()}-${month}.xlsx` };
  }
}

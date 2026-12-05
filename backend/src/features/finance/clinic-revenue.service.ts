import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay } from '../../common/clock/cairo-clock';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { ClinicTerms, daysBetween, dueOnIn, Period, periodFor, projectCases, shiftMonth, stateOf } from './clinic-revenue.logic';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const money = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const HISTORY_MONTHS = 6;

interface TermRow extends ClinicTerms { doctorName: string; active: boolean; notes: string | null }

/** «حسابات العيادات»: each unit's monthly collection (retainer + bonus per started plan), its state, the coming ones, history. */
@Injectable()
export class ClinicRevenueService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private cid(user: TenantPrincipal) { return tenantScope(user) as string; }

  private async terms(companyId: string): Promise<TermRow[]> {
    const rows: any[] = await this.ds.query(
      `SELECT t.doctor_id AS doctorId, d.name AS doctorName, d.active, t.retainer, t.case_bonus AS caseBonus, t.billing_day AS billingDay, t.joined_on AS joinedOn, t.stopped_on AS stoppedOn, t.notes
       FROM fin_clinic_terms t JOIN doctors d ON d.company_id = t.company_id AND d.id = t.doctor_id WHERE t.company_id = ? ORDER BY d.name`,
      [companyId],
    );
    return rows.map((r) => ({ doctorId: Number(r.doctorId), doctorName: r.doctorName, active: Boolean(Number(r.active)), retainer: money(r.retainer), caseBonus: money(r.caseBonus), billingDay: Number(r.billingDay) || 1, joinedOn: r.joinedOn || null, stoppedOn: r.stoppedOn || null, notes: r.notes ?? null }));
  }

  /** The started-plan cases of one unit in a day range (inclusive), from the accounts' cases. */
  private async cases(companyId: string, doctorId: number, from: string, to: string) {
    const rows: any[] = await this.ds.query(
      `SELECT fc.id, fc.case_name AS caseName, fc.phone, fc.day AS visitDay, fc.plan_started_on AS planStartedOn, COALESCE(e.name, fc.employee_name) AS employeeName
       FROM fin_cases fc LEFT JOIN fin_employees e ON e.company_id = fc.company_id AND e.id = fc.employee_id
       WHERE fc.company_id = ? AND fc.doctor_id = ? AND fc.plan_started = 1 AND fc.plan_started_on >= ? AND fc.plan_started_on <= ? ORDER BY fc.plan_started_on, fc.id`,
      [companyId, doctorId, from, to],
    );
    return rows.map((r) => ({ id: Number(r.id), caseName: r.caseName, phone: r.phone, visitDay: r.visitDay, planStartedOn: r.planStartedOn, employeeName: r.employeeName }));
  }

  private async collections(companyId: string) {
    const rows: any[] = await this.ds.query('SELECT doctor_id AS doctorId, due_on AS dueOn, amount, note, collected_at AS collectedAt FROM fin_clinic_collections WHERE company_id = ?', [companyId]);
    return new Map(rows.map((r) => [`${Number(r.doctorId)}|${r.dueOn}`, { amount: money(r.amount), note: r.note as string | null, collectedAt: r.collectedAt }]));
  }

  private async line(companyId: string, t: TermRow, p: Period, today: string, paid: Awaited<ReturnType<ClinicRevenueService['collections']>>, withCases = true) {
    const cases = await this.cases(companyId, t.doctorId, p.casesFrom, p.casesTo);
    const c = paid.get(`${t.doctorId}|${p.dueOn}`);
    const state = stateOf(!!c, p.dueOn, today);
    const bonus = money(cases.length * t.caseBonus);
    const total = money(p.retainer + bonus);
    const projectedCases = state === 'open' ? projectCases(cases.length, p, today) : cases.length;
    return {
      doctorId: t.doctorId, doctorName: t.doctorName, dueOn: p.dueOn, from: p.from, to: p.to, retainer: p.retainer, caseBonus: t.caseBonus,
      casesCount: cases.length, bonus, total, projectedCases, projectedTotal: money(p.retainer + projectedCases * t.caseBonus),
      state, collectedAmount: c ? c.amount : null, note: c?.note ?? null, daysLeft: Math.max(0, daysBetween(today, p.dueOn)),
      cases: withCases ? cases : [],
    };
  }

  async overview(user: TenantPrincipal, monthRaw?: string) {
    const companyId = this.cid(user);
    const today = cairoDay();
    const thisMonth = today.slice(0, 7);
    const month = MONTH.test(String(monthRaw ?? '')) ? String(monthRaw) : thisMonth;
    const terms = await this.terms(companyId);
    const paid = await this.collections(companyId);

    const lines = [];
    for (const t of terms) { const p = periodFor(t, month); if (p) lines.push(await this.line(companyId, t, p, today, paid)); }
    lines.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.doctorName.localeCompare(b.doctorName, 'ar'));
    const sum = (f: (l: (typeof lines)[number]) => number, arr = lines) => money(arr.reduce((s, l) => s + f(l), 0));
    const overdue = lines.filter((l) => l.state === 'due');
    const totals = {
      collections: lines.length, retainers: sum((l) => l.retainer), bonuses: sum((l) => l.bonus), cases: lines.reduce((s, l) => s + l.casesCount, 0),
      expected: sum((l) => l.total), projected: sum((l) => (l.state === 'open' ? l.projectedTotal : l.total)),
      collected: sum((l) => l.collectedAmount ?? 0), overdue: sum((l) => l.total, overdue), overdueCount: overdue.length,
    };

    // the next collection of every running deal, from today on
    const upcoming = [];
    for (const t of terms) {
      for (const m of [thisMonth, shiftMonth(thisMonth, 1)]) {
        const p = periodFor(t, m);
        if (!p || p.dueOn < today || paid.has(`${t.doctorId}|${p.dueOn}`)) continue;
        upcoming.push(await this.line(companyId, t, p, today, paid, false));
        break;
      }
    }
    upcoming.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    const upcomingTotals = { expected: money(upcoming.reduce((s, l) => s + l.total, 0)), projected: money(upcoming.reduce((s, l) => s + l.projectedTotal, 0)) };

    const history = [];
    for (let i = HISTORY_MONTHS - 1; i >= 0; i--) {
      const m = shiftMonth(month, -i);
      const row = { month: m, retainers: 0, cases: 0, bonuses: 0, expected: 0, projected: 0, collected: 0 };
      for (const t of terms) {
        const p = periodFor(t, m);
        if (!p) continue;
        const l = await this.line(companyId, t, p, today, paid, false);
        row.retainers += l.retainer; row.cases += l.casesCount; row.bonuses += l.bonus; row.expected += l.total;
        row.projected += l.state === 'open' ? l.projectedTotal : l.total; row.collected += l.collectedAmount ?? 0;
      }
      history.push({ ...row, retainers: money(row.retainers), bonuses: money(row.bonuses), expected: money(row.expected), projected: money(row.projected), collected: money(row.collected) });
    }

    const months = Array.from({ length: 13 }, (_, i) => shiftMonth(thisMonth, 1 - i));
    const have = new Set(terms.map((t) => t.doctorId));
    const doctors: any[] = await this.ds.query('SELECT id, name, active FROM doctors WHERE company_id = ? ORDER BY name', [companyId]);
    return {
      month, months, totals, lines, upcoming, upcomingTotals, history,
      terms: terms.map(({ doctorId, doctorName, active, retainer, caseBonus, billingDay, joinedOn, stoppedOn, notes }) => ({ doctorId, doctorName, active, retainer, caseBonus, billingDay, joinedOn, stoppedOn, notes })),
      doctors: doctors.filter((d) => !have.has(Number(d.id))).map((d) => ({ doctorId: Number(d.id), name: d.name, active: Boolean(Number(d.active)) })),
    };
  }

  async setTerms(user: TenantPrincipal, doctorId: number, body: Record<string, any>) {
    const companyId = this.cid(user);
    const [doc] = await this.ds.query('SELECT id FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!doc) throw new NotFoundException('الوحدة غير موجودة');
    const amount = (v: unknown, label: string) => {
      const n = Number(v);
      if (v === '' || v == null || !Number.isFinite(n) || n < 0 || n > 10_000_000) throw new BadRequestException(`${label}: أدخل مبلغًا صحيحًا`);
      return money(n);
    };
    const retainer = amount(body.retainer, 'الاشتراك الشهري');
    const caseBonus = amount(body.caseBonus, 'مكافأة الحالة');
    const billingDay = Number(body.billingDay);
    if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) throw new BadRequestException('يوم التحصيل رقم من 1 إلى 31');
    const day = (v: unknown, label: string) => {
      const s = String(v ?? '').trim();
      if (!s) return null;
      if (!DAY.test(s)) throw new BadRequestException(`${label}: تاريخ غير صحيح`);
      return s;
    };
    const joinedOn = day(body.joinedOn, 'بداية الاتفاق');
    const stoppedOn = day(body.stoppedOn, 'تاريخ الإيقاف');
    if (joinedOn && stoppedOn && stoppedOn < joinedOn) throw new BadRequestException('تاريخ الإيقاف قبل بداية الاتفاق');
    const notes = String(body.notes ?? '').trim().slice(0, 500) || null;
    await this.ds.query(
      `INSERT INTO fin_clinic_terms (company_id, doctor_id, retainer, case_bonus, billing_day, joined_on, stopped_on, notes, updated_by) VALUES (?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE retainer = VALUES(retainer), case_bonus = VALUES(case_bonus), billing_day = VALUES(billing_day), joined_on = VALUES(joined_on),
         stopped_on = VALUES(stopped_on), notes = VALUES(notes), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP(3)`,
      [companyId, doctorId, retainer, caseBonus, billingDay, joinedOn, stoppedOn, notes, user.id],
    );
    return { ok: true };
  }

  async removeTerms(user: TenantPrincipal, doctorId: number) {
    const companyId = this.cid(user);
    const [{ n }] = await this.ds.query('SELECT COUNT(*) AS n FROM fin_clinic_collections WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    if (Number(n) > 0) throw new BadRequestException('لهذه الوحدة تحصيلات مسجّلة؛ سجّل تاريخ الإيقاف بدلًا من الحذف');
    await this.ds.query('DELETE FROM fin_clinic_terms WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    return { ok: true };
  }

  /** Mark a due date collected (with the amount received) or take the mark off. */
  async collect(user: TenantPrincipal, body: Record<string, any>) {
    const companyId = this.cid(user);
    const doctorId = Number(body.doctorId);
    const dueOn = String(body.dueOn ?? '');
    if (!Number.isInteger(doctorId) || doctorId < 1 || !DAY.test(dueOn)) throw new BadRequestException('بيانات التحصيل غير مكتملة');
    const [t] = await this.ds.query('SELECT billing_day AS billingDay FROM fin_clinic_terms WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    if (!t) throw new NotFoundException('لا يوجد اتفاق لهذه الوحدة');
    if (dueOnIn(dueOn.slice(0, 7), Number(t.billingDay)) !== dueOn) throw new BadRequestException('هذا ليس يوم تحصيل هذه الوحدة');
    if (body.collected === false) {
      await this.ds.query('DELETE FROM fin_clinic_collections WHERE company_id = ? AND doctor_id = ? AND due_on = ?', [companyId, doctorId, dueOn]);
      return { ok: true };
    }
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) throw new BadRequestException('أدخل المبلغ المحصّل');
    const note = String(body.note ?? '').trim().slice(0, 300) || null;
    await this.ds.query(
      `INSERT INTO fin_clinic_collections (company_id, doctor_id, due_on, amount, note, collected_by) VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE amount = VALUES(amount), note = VALUES(note), collected_by = VALUES(collected_by), collected_at = CURRENT_TIMESTAMP(3)`,
      [companyId, doctorId, dueOn, money(amount), note, user.id],
    );
    return { ok: true };
  }
}

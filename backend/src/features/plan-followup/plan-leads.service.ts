import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDay, cairoDayOfStamp } from '../../common/clock/cairo-clock';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { industryOf } from '../../modules/companies/industry/industries';
import { nameKey, phonesOfCase, str } from '../finance/finance.logic';
import { searchDigits } from './plan-followup.logic';
import { PlanFollowupService } from './plan-followup.service';

/** The note on a case this flow made or took over, so taking the start back can undo exactly what it did. */
export const ADMIN_PLAN_NOTE = 'بدأ الخطة بتسجيل الـ CRM Admin';

type CaseLite = { id: number; bookingId: number | null; arrived: boolean; source: string; notes: string | null; planStarted: boolean; planStartedOn: string | null; reportedByName: string | null; day: string };

/**
 * «بدأ الخطة العلاجية» on any lead, for a clinic's CRM Admin (the owner): the lead need not have an examined visit.
 * The start lives where every other start lives - the lead's accounts case (fin_cases) - so the bonus, the chase and
 * the reports read it as they read any start. A lead with no case gets one (on its latest booking when it has one).
 */
@Injectable()
export class PlanLeadsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly core: PlanFollowupService) {}

  /** The CRM Admin of a clinic company; nobody else, and never the platform's read-only company view. */
  async allowed(user: TenantPrincipal) {
    if (user.view_as) return false;
    const companyId = tenantScope(user);
    if (!companyId) return false;
    const [c] = await this.ds.query('SELECT industry, owner_user_id AS ownerUserId FROM companies WHERE id = ?', [companyId]);
    if (!c || industryOf(c.industry) !== 'clinic') return false;
    return user.role === 'owner' || c.ownerUserId === user.id;
  }

  private async assertAllowed(user: TenantPrincipal) {
    if (!(await this.allowed(user))) throw new ForbiddenException('تسجيل بداية الخطة لأي lead متاح للـ CRM Admin في شركات العيادات فقط');
    return tenantScope(user) as string;
  }

  /** Every case of these leads: through their bookings, else an unlinked case on one of their numbers (and their name, unless this flow made it). */
  private async casesOf(companyId: string, leads: { id: number; name: string | null; phones: string[] }[]) {
    const out = new Map<number, CaseLite[]>(leads.map((l) => [l.id, []]));
    if (!leads.length) return out;
    const cols = `c.id, c.booking_id AS bookingId, c.arrived, c.source, c.notes, c.plan_started AS planStarted, c.plan_started_on AS planStartedOn, c.day, pr.name AS reportedByName`;
    const shape = (r: any): CaseLite => ({
      id: Number(r.id), bookingId: r.bookingId == null ? null : Number(r.bookingId), arrived: Boolean(Number(r.arrived)), source: r.source, notes: r.notes ?? null,
      planStarted: Boolean(Number(r.planStarted)), planStartedOn: r.planStartedOn ?? null, reportedByName: r.reportedByName ?? null, day: r.day,
    });
    const linked: any[] = await this.ds.query(
      `SELECT ${cols}, b.lead_id AS leadId FROM fin_cases c JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id
       LEFT JOIN users pr ON pr.id = c.plan_reported_by
       WHERE c.company_id = ? AND b.lead_id IN (${leads.map(() => '?').join(',')})`,
      [companyId, ...leads.map((l) => l.id)],
    );
    for (const r of linked) out.get(Number(r.leadId))?.push(shape(r));
    const loose: any[] = await this.ds.query(
      `SELECT ${cols}, c.case_name AS caseName, c.phone FROM fin_cases c LEFT JOIN users pr ON pr.id = c.plan_reported_by
       WHERE c.company_id = ? AND c.booking_id IS NULL`,
      [companyId],
    );
    for (const l of leads) {
      if (!l.phones.length) continue;
      const name = nameKey(l.name);
      for (const r of loose) {
        if (!phonesOfCase(r.phone).some((p) => l.phones.includes(p))) continue;
        if (r.notes === ADMIN_PLAN_NOTE || (name && nameKey(r.caseName) === name)) out.get(l.id)!.push(shape(r));
      }
    }
    return out;
  }

  /** The case that speaks for the lead: a started one, else an attended one, else any; the latest first. */
  private pick(cases: CaseLite[]) {
    const latest = (a: CaseLite, b: CaseLite) => (b.day > a.day || (b.day === a.day && b.id > a.id) ? b : a);
    const best = (list: CaseLite[]) => (list.length ? list.reduce(latest) : null);
    return best(cases.filter((c) => c.arrived && c.planStarted)) ?? best(cases.filter((c) => c.arrived)) ?? best(cases);
  }

  private view(lead: any, c: CaseLite | null) {
    const started = !!c && c.arrived && c.planStarted;
    return {
      leadId: Number(lead.id), name: lead.name, phone: lead.phone, status: lead.status, doctorName: lead.doctorName ?? null, campaignName: lead.campaignName ?? null,
      caseId: c?.id ?? null, started, startedOn: started ? c!.planStartedOn : null, reportedByName: started ? c!.reportedByName : null,
    };
  }

  private leadSelect = `SELECT l.id, l.name, l.phone, l.whatsapp_phone AS whatsappPhone, l.alt_phone AS altPhone, l.status, l.doctor_id AS leadDoctorId,
      COALESCE(l.doctor_id, cg.doctor_id) AS doctorId, d.name AS doctorName, cg.name AS campaignName
    FROM leads l LEFT JOIN campaigns cg ON cg.company_id = l.company_id AND cg.id = l.campaign_id
    LEFT JOIN doctors d ON d.company_id = l.company_id AND d.id = COALESCE(l.doctor_id, cg.doctor_id)`;

  private phonesOf(l: any) {
    return [...new Set([l.phone, l.whatsappPhone, l.altPhone].flatMap((p) => phonesOfCase(p)))];
  }

  private async views(companyId: string, leads: any[]) {
    const cases = await this.casesOf(companyId, leads.map((l) => ({ id: Number(l.id), name: l.name, phones: this.phonesOf(l) })));
    return leads.map((l) => this.view(l, this.pick(cases.get(Number(l.id)) ?? [])));
  }

  /** The search on the «الخطة العلاجية» page: any lead of the company by name or number, with its start. */
  async search(user: TenantPrincipal, qRaw: unknown) {
    if (!(await this.allowed(user))) return { allowed: false, q: '', leads: [] };
    const companyId = tenantScope(user) as string;
    const text = str(qRaw, 60);
    if (!text) return { allowed: true, q: '', leads: [] };
    const digits = searchDigits(text);
    const plain = (col: string) => `REPLACE(REPLACE(REPLACE(COALESCE(${col}, ''), ' ', ''), '-', ''), '+', '')`;
    let where: string;
    let args: any[];
    if (digits.length >= 4) {
      const like = `%${escapeLike(digits)}%`;
      where = `(${plain('l.phone')} LIKE ? OR ${plain('l.whatsapp_phone')} LIKE ? OR ${plain('l.alt_phone')} LIKE ?)`;
      args = [like, like, like];
    } else {
      const like = `%${escapeLike(foldText(text))}%`;
      where = `(${foldSql('l.name')} LIKE ? OR ${foldSql('l.alt_name')} LIKE ? OR EXISTS (SELECT 1 FROM bookings bq WHERE bq.company_id = l.company_id AND bq.lead_id = l.id AND ${foldSql('bq.case_name')} LIKE ?))`;
      args = [like, like, like];
    }
    const rows = await this.ds.query(`${this.leadSelect} WHERE l.company_id = ? AND ${where} ORDER BY l.id DESC LIMIT 50`, [companyId, ...args]);
    return { allowed: true, q: text, leads: await this.views(companyId, rows) };
  }

  /** The lead page's button: whether the caller may press it, and where the lead stands. */
  async one(user: TenantPrincipal, leadId: number) {
    if (!(await this.allowed(user))) return { allowed: false, lead: null };
    const companyId = tenantScope(user) as string;
    const [lead] = await this.ds.query(`${this.leadSelect} WHERE l.company_id = ? AND l.id = ?`, [companyId, leadId]);
    if (!lead) throw new NotFoundException('الـ lead غير موجود');
    return { allowed: true, lead: (await this.views(companyId, [lead]))[0] };
  }

  async setStarted(user: TenantPrincipal, leadId: number, started: unknown) {
    const companyId = await this.assertAllowed(user);
    if (typeof started !== 'boolean') throw new BadRequestException('started لازم يكون true أو false');
    const [lead] = await this.ds.query(`${this.leadSelect} WHERE l.company_id = ? AND l.id = ?`, [companyId, leadId]);
    if (!lead) throw new NotFoundException('الـ lead غير موجود');
    await this.core.finance.syncCases(companyId);
    const phones = this.phonesOf(lead);
    const cases = (await this.casesOf(companyId, [{ id: leadId, name: lead.name, phones }])).get(leadId) ?? [];
    let c = this.pick(cases);

    if (!started) {
      const on = cases.filter((x) => x.arrived && x.planStarted);
      for (const x of on) {
        await this.core.setPlanStarted(companyId, x.id, false, user.id);
        if (x.notes !== ADMIN_PLAN_NOTE) continue;
        // a case this flow made or took over goes back to what it was: a booking's case to the bookings' word, a loose one out of every count
        if (x.bookingId != null) await this.ds.query("UPDATE fin_cases SET source = 'system', notes = NULL, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?", [companyId, x.id]);
        else await this.ds.query('UPDATE fin_cases SET arrived = 0, updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?', [companyId, x.id]);
      }
      if (on.length) await this.core.finance.syncCases(companyId);
      return this.one(user, leadId);
    }

    if (c && c.arrived && c.planStarted) return this.one(user, leadId);
    const twin = await this.core.finance.startedTwinOf(companyId, { id: c?.id ?? null, case_name: lead.name, phone: phones.join(',') });
    if (twin) throw new BadRequestException(this.core.finance.twinMessage(twin));

    if (c && !c.arrived) {
      // a visit whose examination was withdrawn: the CRM Admin's word puts it back, and the bookings' sync leaves it alone
      await this.ds.query(
        "UPDATE fin_cases SET arrived = 1, flags = NULL, source = 'manual', notes = COALESCE(notes, ?), updated_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND id = ?",
        [ADMIN_PLAN_NOTE, companyId, c.id],
      );
    } else if (!c) {
      // no case yet: one on the lead's latest booking that has none, else a loose one on the lead's number
      const [b] = await this.ds.query(
        `SELECT b.id, b.scheduled_for, b.case_name, b.booked_by_user_id AS bookedBy FROM bookings b
         WHERE b.company_id = ? AND b.lead_id = ? AND NOT EXISTS (SELECT 1 FROM fin_cases f WHERE f.company_id = b.company_id AND f.booking_id = b.id)
         ORDER BY b.scheduled_for DESC, b.id DESC LIMIT 1`,
        [companyId, leadId],
      );
      const [emp] = b?.bookedBy ? await this.ds.query('SELECT id FROM fin_employees WHERE company_id = ? AND user_id = ?', [companyId, b.bookedBy]) : [];
      const res: any = await this.ds.query(
        `INSERT INTO fin_cases (company_id, day, doctor_id, case_name, phone, employee_id, arrived, plan_started, booking_id, source, notes, created_by)
         VALUES (?,?,?,?,?,?,1,0,?,'manual',?,?)`,
        [companyId, (b ? cairoDayOfStamp(b.scheduled_for) : null) ?? cairoDay(), lead.doctorId ?? null, (b?.case_name || lead.name || '').slice(0, 200) || null,
          phones[0] ?? str(lead.phone, 40), emp ? Number(emp.id) : null, b ? Number(b.id) : null, ADMIN_PLAN_NOTE, user.id],
      );
      c = { id: Number(res.insertId) } as CaseLite;
    }
    await this.core.setPlanStarted(companyId, c!.id, true, user.id);
    return this.one(user, leadId);
  }
}

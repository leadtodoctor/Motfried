import { BadRequestException, Injectable } from '@nestjs/common';
import { withStatusNames } from '../../common/terms/company-wording';
import { InjectRepository } from '@nestjs/typeorm';
import * as ExcelJS from 'exceljs';
import { DataSource, In, Repository } from 'typeorm';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { LeadPhone } from '../../domain/core/lead-phone.entity';
import { Booking } from '../../domain/history/booking.entity';
import { CallLogEntry } from '../../domain/history/call-log-entry.entity';
import { CallResult } from '../../domain/history/call-result.entity';
import { LeadHandover } from '../../domain/history/lead-handover.entity';
import { Reminder } from '../../domain/history/reminder.entity';
import { Company } from '../../modules/companies/entities/company.entity';
import { effectiveProfile, statusLabelsOf, Terms } from '../../modules/companies/industry/industries';
import { archiveLeads } from '../../domain/core/lead-archive';
import { CompanyMembership, MembershipStatus } from '../../modules/company-memberships/entities/company-membership.entity';
import { LeadListQuery } from './dto/leads.dto';
import { LeadsService } from './leads.service';

export const MAX_EXPORT_ROWS = 20000;

/** "2026-11-03 14:05" in Cairo time: the sheet is read by people in Egypt, not by a computer in UTC. */
const cairoStamp = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(d)
    .replace(',', '');

const STATUS_AR = (t: Terms): Record<string, string> => statusLabelsOf(t);

interface Target {
  id: number;
  status: string;
  owner_user_id: string | null;
  team_id: number | null;
}

/**
 * The leads table's bulk actions and export (the original's /admin/leads/bulk-* and /export). Each action takes a
 * selection, skips what it may not touch and says how many and why rather than failing the whole request, and
 * answers a dry run with the same counts so the dashboard can show them before anything changes.
 */
@Injectable()
export class LeadsBulkService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly leads: LeadsService,
    @InjectRepository(Lead) private readonly leadRepo: Repository<Lead>,
    @InjectRepository(CompanyMembership) private readonly memberships: Repository<CompanyMembership>,
  ) {}

  /** The selected leads the caller may touch (others are simply not found, and counted as skipped). */
  private async targets(user: TenantPrincipal, ids: number[]): Promise<Target[]> {
    const companyId = tenantScope(user) as string;
    const qb = this.leadRepo
      .createQueryBuilder('l')
      .innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
      .leftJoin(Doctor, 'd', 'd.id = COALESCE(l.doctor_id, c.doctor_id) AND d.company_id = l.company_id')
      .where('l.company_id = :company AND l.id IN (:...ids)', { company: companyId, ids: [...new Set(ids)] })
      // a «deleted» (archived) lead takes no bulk action until it is restored
      .andWhere("l.status <> 'archived'");
    if (!hasPermission(user, 'scope.all_teams')) qb.andWhere(user.team_id == null ? '1 = 0' : 'd.team_id = :team', { team: user.team_id });
    const rows = await qb.select(['l.id AS id', 'l.status AS status', 'l.owner_user_id AS owner_user_id', 'd.team_id AS team_id']).getRawMany();
    return rows.map((r) => ({ id: Number(r.id), status: r.status, owner_user_id: r.owner_user_id, team_id: r.team_id == null ? null : Number(r.team_id) }));
  }

  /** Close as unreachable ("مقفول - مبيردش"); a lead with an upcoming booking is left alone. */
  async close(user: TenantPrincipal, ids: number[], dryRun = false) {
    const companyId = tenantScope(user) as string;
    const found = await this.targets(user, ids);
    const open = found.filter((l) => l.status !== 'unreachable');
    const booked = open.length
      ? new Set((await this.dataSource.getRepository(Booking).find({ where: { company_id: companyId, lead_id: In(open.map((l) => l.id)), status: 'scheduled' }, select: { lead_id: true } })).map((b) => Number(b.lead_id)))
      : new Set<number>();
    const closing = open.filter((l) => !booked.has(l.id));
    if (!dryRun && closing.length) {
      await this.dataSource.transaction(async (em) => {
        await em.getRepository(Lead).update({ company_id: companyId, id: In(closing.map((l) => l.id)) }, { status: 'unreachable' });
        await em.getRepository(CallResult).save(
          closing.map((l) => em.getRepository(CallResult).create({ company_id: companyId, lead_id: l.id, user_id: user.id, outcome: 'unreachable', kind: 'manual' })),
        );
      });
    }
    return { dry_run: dryRun, affected: closing.length, skipped_booked: booked.size, skipped: ids.length - closing.length - booked.size };
  }

  /**
   * «حذف» for a selection: the leads move to the archived ones with all their history (nothing leaves the database).
   * A lead with a booking still standing is skipped and named.
   */
  async remove(user: TenantPrincipal, ids: number[], dryRun = false) {
    const companyId = tenantScope(user) as string;
    const found = await this.targets(user, ids);
    const leadIds = found.map((l) => l.id);
    const booked = leadIds.length
      ? new Set((await this.dataSource.getRepository(Booking).find({ where: { company_id: companyId, lead_id: In(leadIds), status: 'scheduled' }, select: { lead_id: true } })).map((b) => Number(b.lead_id)))
      : new Set<number>();
    const archiving = leadIds.filter((id) => !booked.has(id));
    if (!dryRun && archiving.length) await this.dataSource.transaction((em) => archiveLeads(em, companyId, archiving, user.id));
    // skipped_worked keeps its name for older pages: here it lists the leads held back by a standing booking
    return { dry_run: dryRun, affected: archiving.length, archived: true, skipped_worked: [...booked], skipped: ids.length - archiving.length };
  }

  /** Give the selection to one rep; follow-ups and booking reminder calls go with the lead. */
  async assign(user: TenantPrincipal, ids: number[], userId: string, dryRun = false) {
    const companyId = tenantScope(user) as string;
    const rep = await this.memberships.findOne({ where: { company_id: companyId, user_id: userId }, relations: ['user'] });
    if (!rep || rep.status !== MembershipStatus.ACTIVE || (rep.user && rep.user.status !== 'active' && rep.user.status !== 'pending')) {
      throw new BadRequestException({ message: 'الموظف غير موجود أو متوقف', code: 'OWNER_NOT_FOUND' });
    }
    if (!hasPermission(user, 'scope.all_teams') && rep.team_id !== null && rep.team_id !== user.team_id) {
      throw new BadRequestException({ message: 'الموظف ليس في فريقك', code: 'OTHER_TEAM' });
    }
    const found = await this.targets(user, ids);
    // leads never cross teams; a lead already with this rep needs nothing
    const moving = found.filter((l) => l.owner_user_id !== userId && (l.team_id === null || rep.team_id === null || l.team_id === rep.team_id));
    if (!dryRun && moving.length) {
      const now = new Date();
      await this.dataSource.transaction(async (em) => {
        for (const l of moving) {
          await em.getRepository(Lead).update({ company_id: companyId, id: l.id }, { owner_user_id: userId, claimed_at: now });
          await em.getRepository(Lead).createQueryBuilder().update().set({ first_claimed_at: now }).where('company_id = :c AND id = :id AND first_claimed_at IS NULL', { c: companyId, id: l.id }).execute();
          await em.getRepository(LeadHandover).save(em.getRepository(LeadHandover).create({ company_id: companyId, lead_id: l.id, from_user_id: l.owner_user_id, to_user_id: userId, reason: 'manual', attempts: 0 }));
          if (l.owner_user_id) await em.getRepository(Reminder).update({ company_id: companyId, lead_id: l.id, user_id: l.owner_user_id }, { user_id: userId });
          await em
            .getRepository(Booking)
            .createQueryBuilder()
            .update()
            .set({ reminder_owner_user_id: userId })
            .where("company_id = :c AND lead_id = :id AND status = 'scheduled' AND reminder_call_at IS NULL", { c: companyId, id: l.id })
            .execute();
        }
      });
    }
    return { dry_run: dryRun, affected: moving.length, skipped: ids.length - moving.length, rep_name: rep.user?.name ?? null };
  }

  /** The filtered list as an Excel file, right-to-left, in the company's words; too many rows asks for a narrower filter. */
  async export(user: TenantPrincipal, f: LeadListQuery): Promise<Buffer> {
    const companyId = tenantScope(user) as string;
    const company = await this.dataSource.getRepository(Company).findOne({ where: { id: companyId } });
    const t = await withStatusNames(this.dataSource, companyId, effectiveProfile(company?.industry, company?.terms, company?.features).terms);
    const probe = await this.leads.list(user, { ...f, limit: 1, offset: 0 });
    if (probe.total > MAX_EXPORT_ROWS) {
      throw new BadRequestException({ message: `التصدير يتجاوز ${MAX_EXPORT_ROWS} صف؛ ضيّق الفلتر (${t.unit} أو ${t.campaign} أو الفترة) وحاول مرة أخرى`, code: 'EXPORT_TOO_BIG', rows: probe.total });
    }
    const labels = STATUS_AR(t);
    const rows: any[] = [];
    for (let offset = 0; offset < probe.total; offset += 200) rows.push(...(await this.leads.list(user, { ...f, limit: 200, offset })).leads);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(t.clients, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'الاسم', key: 'name', width: 26 },
      { header: 'رقم الهاتف', key: 'phone', width: 16 },
      { header: 'رقم الواتساب', key: 'whatsapp_phone', width: 16 },
      { header: 'اسم آخر', key: 'alt_name', width: 18 },
      { header: 'رقم آخر', key: 'alt_phone', width: 16 },
      { header: 'ملاحظات', key: 'notes', width: 34 },
      { header: 'الحالة', key: 'status', width: 16 },
      { header: t.rep, key: 'owner_name', width: 20 },
      { header: t.campaign, key: 'campaign_name', width: 22 },
      { header: t.unit, key: 'doctor_name', width: 22 },
      { header: 'تاريخ الإضافة', key: 'created_at', width: 18 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow({ ...r, status: labels[r.status] ?? r.status, owner_name: r.owner_name ?? '', created_at: r.created_at ? cairoStamp(new Date(r.created_at)) : '' });
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

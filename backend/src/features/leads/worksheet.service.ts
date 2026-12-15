import { Injectable } from '@nestjs/common';
import { withStatusNames } from '../../common/terms/company-wording';
import * as ExcelJS from 'exceljs';
import { DataSource, In } from 'typeorm';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Service } from '../../domain/core/service.entity';
import { Booking } from '../../domain/history/booking.entity';
import { CallLogEntry } from '../../domain/history/call-log-entry.entity';
import { CallResult } from '../../domain/history/call-result.entity';
import { Company } from '../../modules/companies/entities/company.entity';
import { effectiveProfile, Terms } from '../../modules/companies/industry/industries';
import { LeadListQuery, WorksheetQuery } from './dto/leads.dto';
import { LeadsService } from './leads.service';
import { loadAttemptHistory } from '../../modules/mobile/lifecycle/attempt-history';
import { loadCallPolicy } from '../../modules/mobile/lifecycle/call-policy';
import { buildWorksheet, exportColumns, WorksheetBooking, WorksheetCall, WorksheetLead, WorksheetRow, WORKSHEET_PAGE } from './worksheet';

/** Lead ids per IN (...) list: a ten-thousand-row page is read in slices, never one query per lead. */
const CHUNK = 1000;

/**
 * Feeds the worksheet builder (worksheet.ts) from the database: the leads under the leads list's own filters and
 * team scope, then their calls, dials and bookings in a few batched queries. A sheet is built one page of leads at a
 * time (oldest first), so however many leads the filter matches, no request builds more than WORKSHEET_PAGE rows.
 */
@Injectable()
export class WorksheetService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly leads: LeadsService,
  ) {}

  private async terms(companyId: string): Promise<Terms> {
    const company = await this.dataSource.getRepository(Company).findOne({ where: { id: companyId } });
    return withStatusNames(this.dataSource, companyId, effectiveProfile(company?.industry, company?.terms, company?.features).terms);
  }

  private chunks(ids: number[]) {
    const out: number[][] = [];
    for (let i = 0; i < ids.length; i += CHUNK) out.push(ids.slice(i, i + CHUNK));
    return out;
  }

  /** One page of the sheet, and how many leads the filter matches in all. */
  async page(user: TenantPrincipal, f: WorksheetQuery) {
    const limit = Math.min(f.limit ?? WORKSHEET_PAGE, WORKSHEET_PAGE);
    const total = await this.leads.filtered(user, f).getCount();
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(f.page ?? 1, pages);
    const { rows } = await this.build(user, f, limit, (page - 1) * limit);
    return { rows, count: rows.length, total, page, pages, limit };
  }

  async build(user: TenantPrincipal, f: LeadListQuery, limit: number, offset: number): Promise<{ rows: WorksheetRow[]; terms: Terms }> {
    const companyId = tenantScope(user) as string;
    const terms = await this.terms(companyId);

    const leads: WorksheetLead[] = (
      await this.leads
        .filtered(user, f)
        .leftJoin('l.owner', 'm')
        .leftJoin('m.user', 'u')
        .leftJoin(Service, 's', 's.id = l.service_id AND s.company_id = l.company_id')
        .select([
          'l.id AS id', 'l.name AS name', 'l.phone AS phone', 'l.whatsapp_phone AS whatsapp_phone', 'l.alt_name AS alt_name',
          'l.alt_phone AS alt_phone', 'l.status AS status', 'l.notes AS notes', 'l.claimed_at AS claimed_at',
          'l.first_claimed_at AS first_claimed_at', 'l.whatsapp_sent_at AS whatsapp_sent_at', 'l.whatsapp_count AS whatsapp_count',
          'u.name AS rep_name', 'c.name AS campaign_name', 'd.name AS doctor_name', 's.name AS service_name',
        ])
        .orderBy('l.id', 'ASC')
        .limit(limit)
        .offset(offset)
        .getRawMany()
    ).map((r) => ({ ...r, id: Number(r.id) }));

    const calls: WorksheetCall[] = [];
    const bookings: WorksheetBooking[] = [];
    const dials = new Map<number, number[]>();
    for (const ids of this.chunks(leads.map((l) => l.id))) {
      const callRows = await this.dataSource
        .getRepository(CallResult)
        .createQueryBuilder('cr')
        .leftJoin('cr.user', 'm')
        .leftJoin('m.user', 'u')
        .where("cr.company_id = :company AND cr.lead_id IN (:...ids) AND cr.kind = 'lead'", { company: companyId, ids })
        .select(['cr.lead_id AS lead_id', 'cr.created_at AS created_at', 'cr.outcome AS outcome', 'cr.direction AS direction', 'cr.duration_seconds AS duration_seconds', 'u.name AS caller_name'])
        .orderBy('cr.lead_id', 'ASC')
        .addOrderBy('cr.created_at', 'ASC')
        .addOrderBy('cr.id', 'ASC')
        .getRawMany();
      for (const r of callRows) calls.push({ ...r, lead_id: Number(r.lead_id), duration_seconds: r.duration_seconds == null ? null : Number(r.duration_seconds) });

      const bookingRows = await this.dataSource
        .getRepository(Booking)
        .createQueryBuilder('b')
        .leftJoin(Service, 's', 's.id = b.service_id AND s.company_id = b.company_id')
        .where('b.company_id = :company AND b.lead_id IN (:...ids)', { company: companyId, ids })
        .select(['b.lead_id AS lead_id', 'b.status AS status', 'b.scheduled_for AS scheduled_for', 'b.notes AS notes', 'b.case_name AS case_name', 's.name AS service_name'])
        .orderBy('b.lead_id', 'ASC')
        .addOrderBy('b.id', 'ASC')
        .getRawMany();
      for (const r of bookingRows) bookings.push({ ...r, lead_id: Number(r.lead_id) });

      const dialRows = await this.dataSource
        .getRepository(CallLogEntry)
        .find({ where: { company_id: companyId, lead_id: In(ids), direction: 'outbound' }, select: { lead_id: true, occurred_at: true } });
      for (const d of dialRows) dials.set(Number(d.lead_id), [...(dials.get(Number(d.lead_id)) ?? []), Number(d.occurred_at)]);
    }

    const history = await loadAttemptHistory(this.dataSource, companyId, leads.map((l) => l.id));
    return { rows: buildWorksheet(leads, calls, bookings, dials, terms, new Date(), await loadCallPolicy(this.dataSource, companyId), history), terms };
  }

  /** The same sheet as .xlsx, right-to-left, in the column order of the sheet it replaces. */
  async export(user: TenantPrincipal, f: LeadListQuery): Promise<Buffer> {
    // the whole sheet, built a page at a time so the derived history never sits in memory for every lead at once
    let { rows, terms } = await this.build(user, f, WORKSHEET_PAGE, 0);
    const columns = exportColumns(terms);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('متابعة العملاء', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map(([header]) => ({ header, width: header === '#' ? 6 : header.startsWith('ملاحظات') ? 30 : 16 }));
    ws.getRow(1).font = { bold: true };
    for (let offset = 0; ; ) {
      rows.forEach((r, i) => ws.addRow(columns.map(([, read]) => read(r, offset + i) ?? '')));
      if (rows.length < WORKSHEET_PAGE) break;
      offset += WORKSHEET_PAGE;
      ({ rows } = await this.build(user, f, WORKSHEET_PAGE, offset));
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

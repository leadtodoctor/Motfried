import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { randomBytes } from 'crypto';
import { hasPermission, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { statusLabelsOf, type Terms } from '../../modules/companies/industry/industries';
import { CallAnalyticsService } from '../call-analytics/call-analytics.service';
import { LeadsBulkService } from '../leads/leads-bulk.service';
import { OverdueService } from '../reports/overdue.service';
import { Args, isDay, isUuid, posInt, str, Tool, ToolCtx } from './assistant-common';

/** A file the assistant offers in its answer: what to make, not the bytes; it is made again, fresh, on download. */
export interface DownloadSpec { id: string; kind: ExportKind; args: Record<string, unknown>; name: string }
export type ExportKind = 'leads' | 'overdue' | 'call_analytics' | 'table';
export interface BuiltFile { buffer: Buffer; name: string; type: string }

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_TABLE_ROWS = 300;
const MAX_TABLE_COLS = 15;
const NEEDS: Record<ExportKind, string> = { leads: 'dashboard.view', overdue: 'dashboard.view', call_analytics: 'leads.manage', table: 'dashboard.view' };
const day = () => new Date().toISOString().slice(0, 10);
/** A file name the member reads: Arabic is fine, path and header characters are not. */
const fileName = (v: unknown, fallback: string) => (str(v, 80) ?? fallback).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim() || fallback;

/**
 * Files «المساعد الذكي» hands the member to download: the leads list, overdue leads and call analytics made by the
 * dashboard's own exports, or a table it put together from what the tools returned. Only the request is kept with
 * the answer; each download makes the file again with the downloading member's principal, so it never shows more
 * than that member may see now, and never another company's data.
 */
@Injectable()
export class AssistantExports {
  constructor(
    private readonly leads: LeadsBulkService,
    private readonly overdue: OverdueService,
    private readonly calls: CallAnalyticsService,
  ) {}

  tool(): Tool {
    return {
      name: 'make_file',
      needs: ['dashboard.view'],
      description: (t) =>
        `يجهّز ملفًا يحمّله المستخدم من رسالتك (زر تحميل يظهر تحتها). kind: leads (قائمة ${t.leads} كاملة بالأرقام، مع فلاتر search, status, campaign_id, unit_id, owner_user_id, from, to)، ` +
        `overdue (${t.leads} المتأخرة)، call_analytics (تحليلات المكالمات لكل موظف from, to)، أو table (جدول تبنيه أنت من نتائج الأدوات: title, columns[], rows[][]). ` +
        'استخدمه حين يطلب المستخدم ملفًا أو Excel أو تقريرًا يحمّله. لا تكتب رابطًا بنفسك؛ قل إن الملف جاهز تحت الرسالة.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['leads', 'overdue', 'call_analytics', 'table'] },
          name: { type: 'string', description: 'اسم الملف بالعربية' },
          search: { type: 'string' }, status: { type: 'string' }, campaign_id: { type: 'integer' }, unit_id: { type: 'integer' },
          owner_user_id: { type: 'string' }, rep_id: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
          title: { type: 'string' }, columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: {} } },
        },
        required: ['kind'],
      },
      run: (ctx, a) => this.offer(ctx, a),
    };
  }

  /** Checks the request by making the file once, then offers it with the answer. */
  private async offer(ctx: ToolCtx, a: Args) {
    if (!ctx.offer) return { ok: false, message: 'لا يمكن إرفاق ملف هنا' };
    const kind = String(a.kind) as ExportKind;
    if (!(kind in NEEDS)) return { ok: false, message: 'kind غير معروف' };
    const args = this.argsOf(kind, a);
    const built = await this.build(ctx.user, ctx.terms, kind, args, fileName(a.name, ''));
    const spec: DownloadSpec = { id: randomBytes(6).toString('hex'), kind, args, name: built.name };
    ctx.offer(spec);
    return { ok: true, file: built.name, status: 'الملف جاهز، ويظهر زر تحميله تحت رسالتك. لا تكتب رابطًا.' };
  }

  /** Only what each kind uses, checked: nothing else the model wrote is kept. */
  private argsOf(kind: ExportKind, a: Args): Record<string, unknown> {
    const name = str(a.name, 80) ?? undefined;
    if (kind === 'leads') {
      return {
        name, q: str(a.search, 60) ?? undefined, status: str(a.status, 200)?.replace(/\s+/g, '') ?? undefined, campaign_id: posInt(a.campaign_id) ?? undefined,
        doctor_id: posInt(a.unit_id) ?? undefined, owner: a.owner_user_id === 'none' ? 'none' : isUuid(a.owner_user_id) ? a.owner_user_id : undefined,
        from: isDay(a.from) ? a.from : undefined, to: isDay(a.to) ? a.to : undefined,
      };
    }
    if (kind === 'overdue') return { name, campaignId: posInt(a.campaign_id) ? String(posInt(a.campaign_id)) : undefined, doctorId: posInt(a.unit_id) ? String(posInt(a.unit_id)) : undefined, repId: isUuid(a.rep_id) ? a.rep_id : undefined };
    if (kind === 'call_analytics') return { name, from: isDay(a.from) ? a.from : undefined, to: isDay(a.to) ? a.to : undefined, repId: isUuid(a.rep_id) ? a.rep_id : undefined };
    const columns = Array.isArray(a.columns) ? a.columns.slice(0, MAX_TABLE_COLS).map((c) => String(c ?? '').slice(0, 60)) : [];
    if (!columns.length) throw new BadRequestException('الجدول يحتاج columns');
    const rows = Array.isArray(a.rows) ? a.rows.slice(0, MAX_TABLE_ROWS).map((r) => (Array.isArray(r) ? r : []).slice(0, columns.length).map((v) => (typeof v === 'number' ? v : String(v ?? '').slice(0, 200)))) : [];
    if (!rows.length) throw new BadRequestException('الجدول بلا صفوف');
    // kept with the answer: small enough for the message row
    while (rows.length > 1 && JSON.stringify(rows).length > 40_000) rows.pop();
    return { name, title: str(a.title, 80) ?? undefined, columns, rows };
  }

  /** Makes the file with this member's principal and permissions (again on every download). */
  async build(user: TenantPrincipal, terms: Terms, kind: ExportKind, args: Record<string, any>, nameHint = ''): Promise<BuiltFile> {
    if (!hasPermission(user, NEEDS[kind])) throw new ForbiddenException('ليست لديك صلاحية هذا الملف');
    const base = fileName(nameHint || args.name, '');
    if (kind === 'leads') {
      const { name: _n, ...q } = args;
      return { buffer: await this.leads.export(user, q as any), name: `${base || terms.leads}-${day()}.xlsx`, type: XLSX };
    }
    if (kind === 'call_analytics') {
      const r = await this.calls.exportCsv(user, { from: args.from, to: args.to, repId: args.repId });
      return { buffer: Buffer.from(r.csv, 'utf8'), name: `${base || 'تحليلات المكالمات'}-${day()}.csv`, type: 'text/csv; charset=utf-8' };
    }
    if (kind === 'overdue') {
      const r: any = await this.overdue.list(user, { campaignId: args.campaignId, doctorId: args.doctorId, repId: args.repId });
      const labels: Record<string, string> = statusLabelsOf(terms);
      const rows = r.leads.map((l: any) => [l.name, l.phone, labels[l.status] ?? l.status, l.repName ?? '', l.doctorName ?? '', l.claimed_at ?? '', l.notes ?? '']);
      return this.sheet(`${base || `${terms.leads} المتأخرة`}-${day()}.xlsx`, `${terms.leads} المتأخرة`, ['الاسم', 'الهاتف', 'الحالة', 'الموظف', terms.unit, 'تاريخ الاستلام', 'ملاحظات'], rows);
    }
    return this.sheet(`${base || args.title || 'تقرير'}-${day()}.xlsx`, args.title || 'تقرير', args.columns, args.rows, 'أعدّه المساعد الذكي من بيانات النظام');
  }

  private async sheet(name: string, title: string, columns: string[], rows: unknown[][], note?: string): Promise<BuiltFile> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map((h, i) => ({ header: h, key: `c${i}`, width: Math.min(40, Math.max(12, h.length + 4)) }));
    ws.getRow(1).font = { bold: true };
    for (const r of rows) ws.addRow(Object.fromEntries(columns.map((_, i) => [`c${i}`, r[i] ?? ''])));
    if (note) { ws.addRow({}); ws.addRow({ c0: note }).font = { italic: true, color: { argb: 'FF888888' } }; }
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), name, type: XLSX };
  }
}

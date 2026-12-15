import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { hasPermission, TenantPrincipal } from '../../common/tenant/tenant-scope';
import { liveUser } from '../../common/users/live-user';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { guessSheetColumns } from '../../common/sheet/guess-columns';
import { statusLabelsOf, type Terms } from '../../modules/companies/industry/industries';
import { PlanLimitsService } from '../../modules/subscriptions/plan-limits.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { OverviewService } from '../reports/overview.service';
import { RepsReportService } from '../reports/reps-report.service';
import { DoctorSheetsService } from '../uploads/doctor-sheets.service';
import { UploadsService } from '../uploads/uploads.service';
import { AssistantFiles } from './assistant-files';
import { searchGuide } from './assistant-guide';
import type { LlmTool } from './llm.client';

/**
 * Everything a tool knows about who is asking. It is built by the server from the signed-in principal (the JWT, resolved
 * against the database on every request); no tool takes a company, a user or a permission from the model's arguments.
 */
export interface ToolCtx {
  user: TenantPrincipal;
  companyId: string;
  terms: Terms;
  /** Called by a proposing tool: stores the action for the member to confirm and returns its id. */
  propose: (kind: ActionKind, payload: unknown, summary: ActionSummary) => Promise<number>;
}

export type ActionKind = 'create_campaign' | 'add_leads';
export interface ActionSummary { title: string; rows: { label: string; value: string }[]; warnings: string[] }

interface Tool {
  name: string;
  /** Every permission listed is needed for the tool to be offered and run. */
  needs: string[];
  /** A tool that prepares a change (offered only to members who may change things, never in the read-only company view). */
  write?: boolean;
  description: (t: Terms) => string;
  parameters: Record<string, unknown>;
  run: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<unknown>;
}

const MAX_LIST = 40;
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const posInt = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 2 ** 31 ? Number(v) : null);
const str = (v: unknown, max = 255): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const ids = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.map(posInt).filter((x): x is number => x !== null))].slice(0, 200) : []);
const uuids = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 200) : [];
const marks = (a: unknown[]) => a.map(() => '?').join(',');
/** A refusal the model reads and explains: missing details, a wrong id, a plan limit. */
const fail = (message: string, extra: Record<string, unknown> = {}) => ({ ok: false, message, ...extra });
const errText = (e: unknown) => {
  if (e instanceof HttpException) {
    const r: any = e.getResponse();
    const m = typeof r === 'string' ? r : Array.isArray(r?.message) ? r.message.join('، ') : r?.message;
    return String(m ?? e.message);
  }
  return 'تعذّر تنفيذ الطلب';
};

const COLUMN_PARAMS = {
  phone_column: { type: 'string', description: 'اسم عمود رقم الجوال كما في الملف، فقط إذا لم يُتعرّف عليه تلقائيًا' },
  name_column: { type: 'string', description: 'اسم عمود الاسم كما في الملف (اختياري)' },
  whatsapp_column: { type: 'string', description: 'اسم عمود الواتساب كما في الملف (اختياري)' },
};

/**
 * The assistant's tools. Read tools call the same services the dashboard's pages call, with the member's own principal,
 * so they see exactly what those pages would show them. Proposing tools only check the details and store an action:
 * the change itself runs in `execute`, after the member presses «تأكيد» in their own browser.
 */
@Injectable()
export class AssistantTools {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly overview: OverviewService,
    private readonly repsReport: RepsReportService,
    private readonly campaigns: CampaignsService,
    private readonly sheets: DoctorSheetsService,
    private readonly uploads: UploadsService,
    private readonly files: AssistantFiles,
    private readonly limits: PlanLimitsService,
  ) {}

  private readonly tools: Tool[] = [
    {
      name: 'company_report',
      needs: ['dashboard.view'],
      description: (t) => `أرقام الشركة: عدد ${t.leads} حسب الحالة، و${t.leads} الداخلة في فترة لكل ${t.unit} ولكل حملة، و${t.bookings} والحضور ونتائج المكالمات في الفترة. بدون فترة = اليوم.`,
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'أول يوم YYYY-MM-DD' },
          to: { type: 'string', description: 'آخر يوم YYYY-MM-DD' },
          campaign_id: { type: 'integer', description: 'حملة واحدة (اختياري)' },
          unit_id: { type: 'integer', description: 'رقم الجهة/الدكتور/المشروع (اختياري)' },
        },
      },
      run: (ctx, a) => this.report(ctx, a),
    },
    {
      name: 'team_performance',
      needs: ['reports.view'],
      description: () => 'أداء موظفي الـ Call Center: عدد الليدز لدى كل موظف، والنتائج المسجّلة، وتوزيع الحالات، ومكالمات اليوم.',
      parameters: { type: 'object', properties: {} },
      run: (ctx) => this.team(ctx),
    },
    {
      name: 'list_campaigns',
      needs: ['dashboard.view'],
      description: (t) => `الحملات مع عدد ${t.leads} والشيتات وحالتها. يمكن البحث بالاسم.`,
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          tab: { type: 'string', enum: ['all', 'active', 'inactive', 'noSheet', 'noForm'] },
        },
      },
      run: (ctx, a) => this.listCampaigns(ctx, a),
    },
    {
      name: 'campaign_details',
      needs: ['dashboard.view'],
      description: (t) => `تفاصيل حملة واحدة: ${al(t.service)} و${t.units} والـ Call Center المربوطون والشيتات.`,
      parameters: { type: 'object', properties: { campaign_id: { type: 'integer' } }, required: ['campaign_id'] },
      run: (ctx, a) => this.campaignDetails(ctx, a),
    },
    {
      name: 'list_units',
      needs: ['dashboard.view'],
      description: (t) => `${t.units} النشطون في الشركة (رقم كل ${t.unit} واسمه)، للاختيار منهم.`,
      parameters: { type: 'object', properties: { search: { type: 'string' } } },
      run: (ctx, a) => this.units(ctx, a),
    },
    {
      name: 'list_services',
      needs: ['dashboard.view'],
      description: (t) => `${t.services} النشطة في الشركة (رقم كل منها واسمها).`,
      parameters: { type: 'object', properties: {} },
      run: (ctx) => this.services(ctx),
    },
    {
      name: 'list_call_center',
      needs: ['dashboard.view'],
      description: () => 'موظفو الـ Call Center النشطون (المعرّف والاسم)، للربط بحملة.',
      parameters: { type: 'object', properties: { search: { type: 'string' } } },
      run: (ctx, a) => this.setters(ctx, a),
    },
    {
      name: 'how_to',
      needs: [],
      description: () => 'شرح صفحات الموقع وخطوات تنفيذ أي مهمة فيه (أين الصفحة وماذا تفعل خطوة بخطوة). استخدمه قبل شرح أي خطوات.',
      parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
      run: async (ctx, a) => searchGuide(str(a.question, 300) ?? '', ctx.terms, ctx.user.permissions ?? []),
    },
    {
      name: 'propose_create_campaign',
      needs: ['doctors.manage'],
      write: true,
      description: (t) =>
        `يجهّز حملة جديدة ويعرضها على المستخدم ليؤكدها بزر «تأكيد» (لا ينفذ شيئًا بنفسه). استدعه فقط بعد أن تعرف: اسم الحملة، و${al(t.service)} (service_id أو new_service_name)، و${t.units} (unit_ids أو all_units)، ` +
        `والـ Call Center (call_center_ids، يمكن أن تكون فارغة إذا قال المستخدم ذلك)، ومصدر ${t.leads} (sheet_url أو file_id أو لا شيء).`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          service_id: { type: 'integer' },
          new_service_name: { type: 'string', description: 'خدمة جديدة بالاسم إذا لم تكن في القائمة' },
          all_units: { type: 'boolean' },
          unit_ids: { type: 'array', items: { type: 'integer' } },
          call_center_ids: { type: 'array', items: { type: 'string' } },
          sheet_url: { type: 'string', description: 'رابط Google Sheet' },
          sheet_interval_minutes: { type: 'integer', description: 'كل كم دقيقة يُسحب الجديد (10 إلى 1440، الافتراضي 30)' },
          file_id: { type: 'string', description: 'معرّف ملف أرفقه المستخدم' },
          ...COLUMN_PARAMS,
        },
        required: ['name'],
      },
      run: (ctx, a) => this.proposeCampaign(ctx, a),
    },
    {
      name: 'propose_add_leads',
      needs: ['uploads.manage'],
      write: true,
      description: (t) => `يجهّز إضافة ${t.leads} إلى حملة موجودة من ملف أرفقه المستخدم أو من رابط Google Sheet، ويعرض المعاينة ليؤكدها المستخدم (لا ينفذ شيئًا بنفسه).`,
      parameters: {
        type: 'object',
        properties: { campaign_id: { type: 'integer' }, file_id: { type: 'string' }, sheet_url: { type: 'string' }, sheet_interval_minutes: { type: 'integer' }, ...COLUMN_PARAMS },
        required: ['campaign_id'],
      },
      run: (ctx, a) => this.proposeAddLeads(ctx, a),
    },
  ];

  /** The tools this member may use, in the shape the model takes. */
  available(user: TenantPrincipal, t: Terms): LlmTool[] {
    return this.allowed(user).map((x) => ({ type: 'function', function: { name: x.name, description: x.description(t), parameters: x.parameters } }));
  }

  private allowed(user: TenantPrincipal) {
    return this.tools.filter((x) => x.needs.every((p) => hasPermission(user, p)) && !(x.write && user.view_as));
  }

  /** Runs one tool call. A tool this member may not use is refused here as well, whatever the model asked for. */
  async run(ctx: ToolCtx, name: string, rawArgs: string): Promise<unknown> {
    const tool = this.allowed(ctx.user).find((x) => x.name === name);
    if (!tool) return fail('هذه الأداة غير متاحة لهذا المستخدم');
    let args: Record<string, unknown> = {};
    try {
      const parsed = rawArgs ? JSON.parse(rawArgs) : {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed;
    } catch {
      return fail('مدخلات الأداة ليست JSON صحيحًا');
    }
    try {
      return await tool.run(ctx, args);
    } catch (e) {
      return fail(errText(e));
    }
  }

  // ───────────────────────────── read ─────────────────────────────

  private async report(ctx: ToolCtx, a: Record<string, unknown>) {
    const labels: Record<string, string> = statusLabelsOf(ctx.terms);
    const q = { campaignId: posInt(a.campaign_id) ? String(posInt(a.campaign_id)) : undefined, doctorId: posInt(a.unit_id) ? String(posInt(a.unit_id)) : undefined };
    const all = await this.overview.overview(ctx.user, q);
    const day = await this.overview.day(ctx.user, { ...q, fromDate: isDay(a.from) ? a.from : undefined, toDate: isDay(a.to) ? a.to : undefined });
    const arrivals: any = day.leadsToday;
    return {
      all_time: { total: all.total, by_status: all.statusCounts.map((s: any) => ({ status: labels[s.status] ?? s.status, count: s.count })), calls_recorded: all.totalCalls, call_center_staff: all.repCount },
      period: {
        from: arrivals?.period?.from ?? day.date, to: arrivals?.period?.to ?? day.date,
        new_leads: arrivals?.total, returned_leads: arrivals?.returned, by_source: arrivals?.bySource,
        by_unit: (arrivals?.byDoctor ?? []).slice(0, 15).map((d: any) => ({ id: d.doctorId, name: d.doctorName, new: d.n, returned: d.returned })),
        by_campaign: (arrivals?.byCampaign ?? []).slice(0, 15).map((c: any) => ({ id: c.campaignId, name: c.campaignName, new: c.n, returned: c.returned })),
        activity: day.activity,
      },
    };
  }

  private async team(ctx: ToolCtx) {
    const labels: Record<string, string> = statusLabelsOf(ctx.terms);
    const { reps } = await this.repsReport.list(ctx.user);
    return {
      staff: reps.slice(0, MAX_LIST).map((r: any) => ({
        name: r.name, leads: r.leadCount, outcomes_recorded: r.outcomeCount,
        by_status: (r.statusBreakdown ?? []).map((s: any) => ({ status: labels[s.status] ?? s.status, count: s.c })),
        today_calls: r.todayCalls,
      })),
    };
  }

  private async listCampaigns(ctx: ToolCtx, a: Record<string, unknown>) {
    const tab = ['all', 'active', 'inactive', 'noSheet', 'noForm'].includes(String(a.tab)) ? (a.tab as any) : 'all';
    const r = await this.campaigns.browse(ctx.user, { q: str(a.search, 100) ?? undefined, tab, limit: MAX_LIST });
    return {
      total: r.total, counts: r.counts,
      campaigns: r.items.map((c: any) => ({ id: c.id, name: c.name, service: c.serviceName, unit: c.doctorName, all_units: c.allDoctors, units_count: c.doctorCount, leads: c.leads, sheets: c.sheets, active: c.active, created: c.createdAt?.slice(0, 10) })),
    };
  }

  private async campaignDetails(ctx: ToolCtx, a: Record<string, unknown>) {
    const id = posInt(a.campaign_id);
    if (!id) return fail('campaign_id مطلوب');
    const d: any = await this.campaigns.detail(ctx.user, id);
    const unitNames = d.doctorIds.length ? await this.ds.query(`SELECT id, name FROM doctors WHERE company_id = ? AND id IN (${marks(d.doctorIds)})`, [ctx.companyId, ...d.doctorIds]) : [];
    const setterNames = d.setters.length ? await this.ds.query(`SELECT id, name FROM users WHERE id IN (${marks(d.setters)})`, d.setters) : [];
    const sheets = await this.sheets.listForCampaign(ctx.user, id);
    const [{ leads }] = await this.ds.query('SELECT COUNT(*) AS leads FROM leads WHERE company_id = ? AND campaign_id = ?', [ctx.companyId, id]);
    return {
      id: d.id, name: d.name, created: d.createdAt?.slice(0, 10), service: d.service?.name ?? null, all_units: d.allDoctors,
      units: unitNames.map((u: any) => u.name), call_center: setterNames.map((u: any) => u.name), leads: Number(leads),
      messages: d.messages.length, registration_link: d.form ? 'موجود' : 'غير موجود',
      sheets: sheets.map((s) => ({ label: s.label, enabled: s.enabled, last_status: s.lastStatus, total_added: s.totalAdded })),
      page: `/campaigns/${d.id}`,
    };
  }

  private async units(ctx: ToolCtx, a: Record<string, unknown>) {
    const s = str(a.search, 100);
    const rows = await this.ds.query(
      `SELECT id, name, specialty FROM doctors WHERE company_id = ? AND active = 1${s ? ` AND ${foldSql('name')} LIKE ?` : ''} ORDER BY name LIMIT 100`,
      s ? [ctx.companyId, `%${escapeLike(foldText(s))}%`] : [ctx.companyId],
    );
    return { units: rows.map((r: any) => ({ id: Number(r.id), name: r.name, specialty: r.specialty ?? undefined })) };
  }

  private async services(ctx: ToolCtx) {
    const rows = await this.ds.query('SELECT id, name FROM services WHERE company_id = ? AND active = 1 ORDER BY name LIMIT 100', [ctx.companyId]);
    return { services: rows.map((r: any) => ({ id: Number(r.id), name: r.name })) };
  }

  private async setters(ctx: ToolCtx, a: Record<string, unknown>) {
    const s = str(a.search, 100);
    const rows = await this.ds.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
        WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')}${s ? ` AND ${foldSql('u.name')} LIKE ?` : ''}
        ORDER BY u.name LIMIT 100`,
      s ? [ctx.companyId, `%${escapeLike(foldText(s))}%`] : [ctx.companyId],
    );
    return { call_center: rows.map((r: any) => ({ id: r.id, name: r.name })) };
  }

  // ───────────────────────────── proposals ─────────────────────────────

  /** The column mapping for a file or sheet: the model's names when given (they must be real columns), else a guess. */
  private columns(headers: string[], a: Record<string, unknown>) {
    const guess = guessSheetColumns(headers);
    const pick = (v: unknown, fallback?: string) => {
      const s = str(v, 500);
      if (s === null) return fallback;
      if (!headers.includes(s)) throw new BadRequestException(`العمود «${s}» غير موجود. الأعمدة: ${headers.slice(0, 30).join('، ')}`);
      return s;
    };
    const phone = pick(a.phone_column, guess.phone);
    if (!phone) throw new BadRequestException(`لم أتعرّف على عمود رقم الجوال. اسأل المستخدم أي عمود هو. الأعمدة: ${headers.slice(0, 30).join('، ')}`);
    return { phone, name: pick(a.name_column, guess.name), phoneBackup: guess.phoneBackup, nameBackup: guess.nameBackup, whatsapp: pick(a.whatsapp_column, guess.whatsapp) };
  }

  private colRow(c: { phone: string; name?: string; whatsapp?: string }) {
    return { label: 'الأعمدة', value: [`الجوال: ${c.phone}`, c.name ? `الاسم: ${c.name}` : null, c.whatsapp ? `الواتساب: ${c.whatsapp}` : null].filter(Boolean).join(' · ') };
  }

  private interval(v: unknown) {
    const n = posInt(v);
    return n ? Math.min(Math.max(n, 10), 1440) : 30;
  }

  /** A leads source for a campaign: a sheet link (read now for its columns) or an attached file. */
  private async source(ctx: ToolCtx, a: Record<string, unknown>) {
    const url = str(a.sheet_url, 1000);
    const fileId = str(a.file_id, 40);
    if (url && fileId) throw new BadRequestException('اختر مصدرًا واحدًا: رابط الشيت أو الملف');
    if ((url || fileId) && !hasPermission(ctx.user, 'uploads.manage')) throw new BadRequestException('ليست لديك صلاحية رفع الشيتات');
    if (url) {
      const h = await this.sheets.headers(ctx.user, url);
      return { kind: 'sheet' as const, url, rows: h.totalRows, columns: this.columns(h.headers, a), interval: this.interval(a.sheet_interval_minutes) };
    }
    if (fileId) {
      const f = this.files.get(fileId, ctx.companyId, ctx.user.id);
      if (!f) throw new BadRequestException('الملف غير موجود أو انتهت صلاحيته؛ اطلب من المستخدم إرفاقه مرة أخرى');
      return { kind: 'file' as const, fileId: f.id, name: f.name, rows: f.rows, columns: this.columns(f.headers, a) };
    }
    return null;
  }

  private async proposeCampaign(ctx: ToolCtx, a: Record<string, unknown>) {
    const t = ctx.terms;
    const name = str(a.name);
    if (!name) return fail('اسم الحملة مطلوب');
    const missing: string[] = [];

    const serviceId = posInt(a.service_id);
    const newServiceName = serviceId ? null : str(a.new_service_name);
    let serviceName: string | null = null;
    if (serviceId) {
      const [s] = await this.ds.query('SELECT name FROM services WHERE company_id = ? AND id = ? AND active = 1', [ctx.companyId, serviceId]);
      if (!s) return fail(`${t.service} غير موجودة أو متوقفة`, await this.services(ctx));
      serviceName = s.name;
    } else if (newServiceName) serviceName = `${newServiceName} (جديدة)`;
    else missing.push('service');

    const allUnits = a.all_units === true;
    const unitIds = allUnits ? [] : ids(a.unit_ids);
    let unitNames: string[] = [];
    if (unitIds.length) {
      const rows = await this.ds.query(`SELECT id, name FROM doctors WHERE company_id = ? AND active = 1 AND id IN (${marks(unitIds)})`, [ctx.companyId, ...unitIds]);
      if (rows.length !== unitIds.length) return fail(`أحد ${t.units} المختارين غير موجود أو متوقف`, await this.units(ctx, {}));
      unitNames = rows.map((r: any) => r.name);
    } else if (!allUnits) missing.push('units');

    if (missing.length) {
      return fail('تنقص بيانات؛ اسأل المستخدم عنها واعرض عليه الاختيارات', {
        missing, ...(missing.includes('service') ? await this.services(ctx) : {}), ...(missing.includes('units') ? await this.units(ctx, {}) : {}),
      });
    }

    const setterIds = uuids(a.call_center_ids);
    let setterNames: string[] = [];
    if (setterIds.length) {
      const rows = await this.ds.query(
        `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
          WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')} AND u.id IN (${marks(setterIds)})`,
        [ctx.companyId, ...setterIds],
      );
      if (rows.length !== setterIds.length) return fail('أحد الموظفين المختارين غير موجود أو موقوف أو ليس Call Center', await this.setters(ctx, {}));
      setterNames = rows.map((r: any) => r.name);
    }

    await this.limits.assertRoom(ctx.companyId, 'campaigns', ctx.user);
    const src = await this.source(ctx, a);
    if (src?.kind === 'sheet') await this.limits.assertRoom(ctx.companyId, 'sheets', ctx.user);

    const warnings: string[] = [];
    if (!setterIds.length) warnings.push(`لن يُربط أي موظف Call Center؛ ستبقى ${t.leads} في ${t.pool} حتى تربط موظفًا.`);
    const summary: ActionSummary = {
      title: `إنشاء حملة «${name}»`,
      rows: [
        { label: t.service, value: serviceName! },
        { label: t.units, value: allUnits ? `جميع ${t.units}` : unitNames.join('، ') },
        { label: 'الـ Call Center', value: setterNames.length ? setterNames.join('، ') : 'لا أحد' },
        { label: `مصدر ${t.leads}`, value: !src ? 'لا شيء الآن' : src.kind === 'sheet' ? `Google Sheet (${src.rows} صف، يُسحب كل ${src.interval} دقيقة)` : `ملف ${src.name} (${src.rows} صف)` },
        ...(src ? [this.colRow(src.columns)] : []),
      ],
      warnings,
    };
    const payload = { name, serviceId, newServiceName, allUnits, unitIds, setterIds, source: src };
    const id = await ctx.propose('create_campaign', payload, summary);
    return { ok: true, action_id: id, status: 'بانتظار تأكيد المستخدم بزر «تأكيد» تحت رسالتك. لم يُنفّذ شيء بعد.', summary };
  }

  private async proposeAddLeads(ctx: ToolCtx, a: Record<string, unknown>) {
    const t = ctx.terms;
    const campaignId = posInt(a.campaign_id);
    if (!campaignId) return fail('campaign_id مطلوب');
    const c: any = await this.campaigns.detail(ctx.user, campaignId);
    const src = await this.source(ctx, a);
    if (!src) return fail('اطلب من المستخدم إرفاق ملف Excel/CSV أو إرسال رابط Google Sheet');
    const rows: ActionSummary['rows'] = [{ label: 'الحملة', value: c.name }];
    const warnings: string[] = [];
    let payload: Record<string, unknown>;
    if (src.kind === 'file') {
      // the same preview the upload page shows: what is new, what is already there, what is broken
      const f = this.files.get(src.fileId, ctx.companyId, ctx.user.id)!;
      const started = await this.uploads.start(ctx.user, campaignId, { buffer: f.buffer, originalname: f.name });
      const preview = await this.uploads.columns(ctx.user, campaignId, started.rawToken, src.columns as any);
      rows.push(
        { label: 'الملف', value: `${f.name} (${preview.totalRows} صف)` },
        this.colRow(src.columns),
        { label: 'سيُضاف', value: String(preview.validCount) },
        { label: 'مكرر', value: String(preview.duplicateCount) },
        { label: 'رقم غير صحيح', value: String(preview.invalidCount) },
      );
      if (preview.warning) warnings.push(preview.warning);
      if (started.sheetWarning) warnings.push(started.sheetWarning);
      if (!preview.validCount) return fail(`لا توجد ${t.leads} جديدة في الملف لتُضاف`, { duplicate: preview.duplicateCount, invalid: preview.invalidCount });
      payload = { campaignId, kind: 'file', batchToken: preview.batchToken, validCount: preview.validCount };
    } else {
      await this.limits.assertRoom(ctx.companyId, 'sheets', ctx.user);
      rows.push({ label: 'Google Sheet', value: `${src.rows} صف، يُسحب الجديد كل ${src.interval} دقيقة` }, this.colRow(src.columns));
      payload = { campaignId, kind: 'sheet', url: src.url, columns: src.columns, interval: src.interval, label: c.name };
    }
    const summary: ActionSummary = { title: `إضافة ${t.leads} إلى «${c.name}»`, rows, warnings };
    const id = await ctx.propose('add_leads', payload, summary);
    return { ok: true, action_id: id, status: 'بانتظار تأكيد المستخدم بزر «تأكيد». لم يُنفّذ شيء بعد.', summary };
  }

  // ───────────────────────────── execution (after «تأكيد») ─────────────────────────────

  /**
   * Carries out a confirmed action with the principal of the request that confirmed it, through the dashboard's own
   * services, so every check they make (the company, permissions, plan limits, active staff) applies again now.
   * Returns the lines of the result message.
   */
  async execute(user: TenantPrincipal, terms: Terms, kind: string, payload: any): Promise<{ lines: string[]; link?: string }> {
    const lines: string[] = [];
    if (kind === 'create_campaign') {
      if (!hasPermission(user, 'doctors.manage')) throw new BadRequestException('ليست لديك صلاحية إدارة الحملات');
      const c: any = await this.campaigns.create(user, { name: payload.name, serviceId: payload.serviceId ?? undefined, newServiceName: payload.newServiceName ?? undefined });
      const id = Number(c.id);
      lines.push(`أُنشئت الحملة «${c.name}».`);
      const step = async (label: string, fn: () => Promise<string | void>) => {
        try {
          const extra = await fn();
          lines.push(extra || `✓ ${label}`);
        } catch (e) {
          lines.push(`✗ ${label}: ${errText(e)}`);
        }
      };
      await step(terms.units, async () => { await this.campaigns.setDoctors(user, id, { allDoctors: !!payload.allUnits, doctorIds: payload.unitIds ?? [] }); });
      if (payload.setterIds?.length) await step('ربط الـ Call Center', async () => { await this.campaigns.setSetters(user, id, { userIds: payload.setterIds }); });
      const src = payload.source;
      if (src?.kind === 'sheet') {
        await step('ربط الشيت', async () => {
          if (!hasPermission(user, 'uploads.manage')) throw new BadRequestException('ليست لديك صلاحية رفع الشيتات');
          const s: any = await this.sheets.createForCampaign(user, id, { label: payload.name, sheetUrl: src.url, columns: src.columns, intervalMinutes: src.interval });
          return `✓ رُبط الشيت وأُضيف منه ${s.firstPoll?.added ?? 0} ${terms.lead}.`;
        });
      } else if (src?.kind === 'file') {
        await step('رفع الملف', async () => {
          if (!hasPermission(user, 'uploads.manage')) throw new BadRequestException('ليست لديك صلاحية رفع الشيتات');
          const f = this.files.get(src.fileId, user.company_id!, user.id);
          if (!f) throw new BadRequestException('انتهت صلاحية الملف؛ ارفعه من صفحة الحملة');
          const started = await this.uploads.start(user, id, { buffer: f.buffer, originalname: f.name });
          const preview = await this.uploads.columns(user, id, started.rawToken, src.columns);
          const done = await this.uploads.confirm(user, id, preview.batchToken, true);
          return `✓ أُضيف ${done.validCount} ${terms.lead} من الملف (مكرر: ${preview.duplicateCount}، غير صحيح: ${preview.invalidCount}).`;
        });
      }
      return { lines, link: `/campaigns/${id}` };
    }
    if (kind === 'add_leads') {
      if (!hasPermission(user, 'uploads.manage')) throw new BadRequestException('ليست لديك صلاحية رفع الشيتات');
      const id = Number(payload.campaignId);
      if (payload.kind === 'file') {
        const done = await this.uploads.confirm(user, id, payload.batchToken, true);
        lines.push(`أُضيف ${done.validCount} ${terms.lead} إلى الحملة.`);
      } else {
        const s: any = await this.sheets.createForCampaign(user, id, { label: payload.label, sheetUrl: payload.url, columns: payload.columns, intervalMinutes: payload.interval });
        lines.push(`رُبط الشيت بالحملة وأُضيف منه ${s.firstPoll?.added ?? 0} ${terms.lead}، ويُسحب الجديد كل ${payload.interval} دقيقة.`);
      }
      return { lines, link: `/campaigns/${id}` };
    }
    throw new BadRequestException('إجراء غير معروف');
  }
}

const al = (w: string) => (w.startsWith('ال') || /\s/.test(w) ? w : `ال${w}`);

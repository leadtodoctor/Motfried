import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomInt } from 'crypto';
import { DataSource } from 'typeorm';
import { cairoDay } from '../../common/clock/cairo-clock';
import { TenantPrincipal } from '../../common/tenant/tenant-scope';
import { liveUser } from '../../common/users/live-user';
import type { Terms } from '../../modules/companies/industry/industries';
import { CreateServiceDto } from '../../modules/services/dto/create-service.dto';
import { ServicesService } from '../../modules/services/services.service';
import { AppInviteService } from '../../modules/users/app-invite.service';
import { CreateUserDto } from '../../modules/users/dto/create-user.dto';
import { UsersService } from '../../modules/users/users.service';
import { PlanLimitsService } from '../../modules/subscriptions/plan-limits.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { DoctorsService } from '../clinics/doctors.service';
import { CreateDoctorDto } from '../clinics/dto/clinics.dto';
import { DistributionService } from '../distribution/distribution.service';
import { SetLinksDto } from '../distribution/dto/distribution.dto';
import { LinksService } from '../distribution/links.service';
import { CreateLeadDto, UpdateLeadDto } from '../leads/dto/leads.dto';
import { LeadsService } from '../leads/leads.service';
import { AttendanceDto } from '../performance/dto/performance.dto';
import { PerformanceAdminService } from '../performance/performance-admin.service';
import { DoctorSheetsService } from '../uploads/doctor-sheets.service';
import { ActionSummary, Args, checkDto, errText, fail, ids, isDay, isUuid, marks, maskPhone, Outcome, posInt, str, Task, ToolCtx, uuids, wallTime } from './assistant-common';

/** What a confirmed action may need from the request that confirmed it. */
export interface ExecEnv { baseUrl: string }

const RANKS = ['primary', 'secondary', 'tertiary'] as const;
const RANK_AR: Record<(typeof RANKS)[number], string> = { primary: 'الأساسية', secondary: 'الاحتياطية الأولى', tertiary: 'الاحتياطية الثانية' };
const KINDS_AR: Record<string, string> = { new: 'لم يُتصل بهم', no_answer: 'لم يرد', interested: 'مهتم', follow_up: 'متابعة لاحقة', booked: 'محجوز' };
const ATTENDANCE_AR: Record<string, string> = { absent: 'غياب', leave: 'إجازة', permission: 'إذن' };
/** Roles the assistant may give a new account: never an admin role. */
const NEW_ACCOUNT_ROLES: Record<string, string> = { sales: 'Call Center', media_buyer: 'Media Buyer' };
const yesNo = (b: boolean) => (b ? 'تشغيل' : 'إيقاف');
/** A password the person can read and type: letters and digits, never confusable ones. */
const newPassword = () => {
  const L = 'abcdefghjkmnpqrstuvwxyz';
  const D = '23456789';
  const pick = (s: string, n: number) => Array.from({ length: n }, () => s[randomInt(s.length)]).join('');
  return `${pick(L, 1).toUpperCase()}${pick(L, 4)}${pick(D, 4)}`;
};
const summary = (title: string, rows: [string, string][], warnings: string[] = []): ActionSummary => ({ title, rows: rows.map(([label, value]) => ({ label, value })), warnings });

/**
 * The tasks the assistant prepares beyond creating a campaign: campaigns, distribution and the team, units, services,
 * accounts, and leads. Each `prepare` checks every name the model gave against the company (and against the DTO the
 * page's request would be checked with), and builds the card from the database's own names. Each `execute` runs only
 * after «تأكيد», with the confirming member's principal, through the dashboard's own services.
 */
@Injectable()
export class AssistantTasks {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly campaigns: CampaignsService,
    private readonly sheets: DoctorSheetsService,
    private readonly links: LinksService,
    private readonly distribution: DistributionService,
    private readonly perf: PerformanceAdminService,
    private readonly doctors: DoctorsService,
    private readonly services: ServicesService,
    private readonly users: UsersService,
    private readonly invites: AppInviteService,
    private readonly leads: LeadsService,
    private readonly limits: PlanLimitsService,
  ) {}

  // ───────────────────────────── shared lookups ─────────────────────────────

  private async campaign(ctx: ToolCtx, id: unknown) {
    const n = posInt(id);
    if (!n) throw new BadRequestException('campaign_id مطلوب (من list_campaigns)');
    const [c] = await this.ds.query('SELECT id, name, active, doctor_id AS doctorId, all_doctors AS allDoctors FROM campaigns WHERE company_id = ? AND id = ?', [ctx.companyId, n]);
    if (!c) throw new BadRequestException('الحملة غير موجودة');
    return { id: Number(c.id), name: c.name as string, active: c.active == null ? true : !!Number(c.active) };
  }

  /** Active, not stopped Call Center members of the company, by id; anyone else is refused. */
  private async setters(ctx: ToolCtx, list: string[]) {
    if (!list.length) return [];
    const rows = await this.ds.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
        WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')} AND u.id IN (${marks(list)})`,
      [ctx.companyId, ...list],
    );
    if (rows.length !== list.length) throw new BadRequestException('أحد الموظفين غير موجود أو موقوف أو ليس Call Center (استخدم list_call_center)');
    const names = new Map<string, string>(rows.map((r: any) => [r.id, r.name as string]));
    return list.map((id) => ({ id, name: names.get(id)! }));
  }

  private async setter(ctx: ToolCtx, id: unknown) {
    if (!isUuid(id)) throw new BadRequestException('user_id مطلوب (من list_call_center)');
    return (await this.setters(ctx, [id]))[0];
  }

  private async unitNames(ctx: ToolCtx, list: number[]) {
    if (!list.length) return [];
    const rows = await this.ds.query(`SELECT id, name FROM doctors WHERE company_id = ? AND active = 1 AND id IN (${marks(list)})`, [ctx.companyId, ...list]);
    if (rows.length !== list.length) throw new BadRequestException(`أحد ${ctx.terms.units} غير موجود أو متوقف (استخدم list_units)`);
    return rows.map((r: any) => r.name as string);
  }

  private async serviceName(ctx: ToolCtx, id: number) {
    const [s] = await this.ds.query('SELECT name FROM services WHERE company_id = ? AND id = ? AND active = 1', [ctx.companyId, id]);
    if (!s) throw new BadRequestException(`${ctx.terms.service} غير موجودة أو متوقفة (استخدم list_services)`);
    return s.name as string;
  }

  private async lead(ctx: ToolCtx, id: unknown) {
    const n = posInt(id);
    if (!n) throw new BadRequestException('lead_id مطلوب (من find_leads)');
    const l: any = await this.leads.get(ctx.user, n);
    return { id: n, name: l.name as string, phone: maskPhone(l.phone), campaign: l.campaign_name as string };
  }

  // ───────────────────────────── the tasks ─────────────────────────────

  list(): Task[] {
    return [
      // ── campaigns
      {
        name: 'propose_campaign_active', kind: 'campaign_active', needs: ['doctors.manage'],
        description: () => 'إيقاف حملة أو تشغيلها.',
        parameters: { type: 'object', properties: { campaign_id: { type: 'integer' }, active: { type: 'boolean' } }, required: ['campaign_id', 'active'] },
        prepare: async (ctx, a) => {
          if (typeof a.active !== 'boolean') return fail('active مطلوبة: true للتشغيل و false للإيقاف');
          const c = await this.campaign(ctx, a.campaign_id);
          if (c.active === a.active) return fail(`الحملة «${c.name}» ${a.active ? 'تعمل' : 'متوقفة'} بالفعل`);
          return { payload: { campaignId: c.id, active: a.active }, summary: summary(`${yesNo(a.active)} حملة «${c.name}»`, [['الحالة الآن', c.active ? 'تعمل' : 'متوقفة'], ['بعد التأكيد', a.active ? 'تعمل' : 'متوقفة']]) };
        },
        execute: async (user, _t, p) => {
          await this.campaigns.setActive(user, p.campaignId, { active: !!p.active });
          return { lines: [p.active ? 'تم تشغيل الحملة.' : 'تم إيقاف الحملة.'], link: `/campaigns/${p.campaignId}` };
        },
      },
      {
        name: 'propose_campaign_update', kind: 'campaign_update', needs: ['doctors.manage'],
        description: (t) => `تعديل حملة موجودة: الاسم، أو ${t.service} (service_id أو new_service_name)، أو ${t.units} (unit_ids أو all_units). أرسل فقط ما سيتغير.`,
        parameters: {
          type: 'object',
          properties: { campaign_id: { type: 'integer' }, name: { type: 'string' }, service_id: { type: 'integer' }, new_service_name: { type: 'string' }, all_units: { type: 'boolean' }, unit_ids: { type: 'array', items: { type: 'integer' } } },
          required: ['campaign_id'],
        },
        prepare: async (ctx, a) => {
          const c = await this.campaign(ctx, a.campaign_id);
          const rows: [string, string][] = [];
          const payload: any = { campaignId: c.id };
          const name = str(a.name);
          if (name && name !== c.name) { payload.name = name; rows.push(['الاسم الجديد', name]); }
          const sid = posInt(a.service_id);
          if (sid) { payload.serviceId = sid; rows.push([ctx.terms.service, await this.serviceName(ctx, sid)]); }
          else if (str(a.new_service_name)) { payload.newServiceName = str(a.new_service_name); rows.push([ctx.terms.service, `${payload.newServiceName} (جديدة)`]); }
          if (a.all_units === true) { payload.units = { all: true, ids: [] }; rows.push([ctx.terms.units, `جميع ${ctx.terms.units}`]); }
          else if (ids(a.unit_ids).length) { const u = ids(a.unit_ids); payload.units = { all: false, ids: u }; rows.push([ctx.terms.units, (await this.unitNames(ctx, u)).join('، ')]); }
          if (!rows.length) return fail('لا يوجد تغيير؛ اسأل المستخدم ماذا يريد أن يغيّر');
          return { payload, summary: summary(`تعديل حملة «${c.name}»`, rows) };
        },
        execute: async (user, t, p) => {
          const lines: string[] = [];
          if (p.name || p.serviceId || p.newServiceName) {
            await this.campaigns.update(user, p.campaignId, { name: p.name, serviceId: p.serviceId, newServiceName: p.newServiceName });
            lines.push('✓ حُفظت بيانات الحملة.');
          }
          if (p.units) {
            await this.campaigns.setDoctors(user, p.campaignId, { allDoctors: p.units.all, doctorIds: p.units.ids });
            lines.push(`✓ حُفظ ${t.units} الحملة.`);
          }
          return { lines, link: `/campaigns/${p.campaignId}` };
        },
      },
      {
        name: 'propose_campaign_call_center', kind: 'campaign_call_center', needs: ['doctors.manage'],
        description: () => 'إضافة موظفي Call Center لحملة أو إزالتهم منها. mode: add (يضيف) أو remove (يزيل) أو set (يجعل القائمة هي هذه بالضبط).',
        parameters: {
          type: 'object',
          properties: { campaign_id: { type: 'integer' }, call_center_ids: { type: 'array', items: { type: 'string' } }, mode: { type: 'string', enum: ['add', 'remove', 'set'] } },
          required: ['campaign_id', 'call_center_ids', 'mode'],
        },
        prepare: async (ctx, a) => {
          const c = await this.campaign(ctx, a.campaign_id);
          const mode = ['add', 'remove', 'set'].includes(String(a.mode)) ? String(a.mode) : 'add';
          const asked = uuids(a.call_center_ids);
          const current: string[] = (await this.campaigns.setters(ctx.user, c.id)).setters.filter((s: any) => s.linked).map((s: any) => s.id);
          const picked = mode === 'remove' ? asked : (await this.setters(ctx, asked)).map((s) => s.id);
          const final = mode === 'set' ? picked : mode === 'add' ? [...new Set([...current, ...picked])] : current.filter((id) => !picked.includes(id));
          const names = await this.nameMap([...current, ...final]);
          const after = final.map((id) => names.get(id) ?? '—');
          return {
            payload: { campaignId: c.id, userIds: final },
            summary: summary(`الـ Call Center في حملة «${c.name}»`, [['الآن', current.map((id) => names.get(id) ?? '—').join('، ') || 'لا أحد'], ['بعد التأكيد', after.join('، ') || 'لا أحد']], final.length ? [] : [`لن يسحب أحد ${ctx.terms.leads} هذه الحملة.`]),
          };
        },
        execute: async (user, _t, p) => {
          await this.campaigns.setSetters(user, p.campaignId, { userIds: p.userIds });
          return { lines: ['✓ حُفظ موظفو الحملة.'], link: `/campaigns/${p.campaignId}` };
        },
      },
      {
        name: 'propose_campaign_links', kind: 'campaign_links', needs: ['doctors.manage'],
        description: (t) => `إنشاء أو تشغيل رابط تسجيل ${t.leads} (registration) و/أو رابط النتائج المحمي بكلمة مرور (results)، أو إيقافهما. new_results_password=true لتغيير كلمة مرور رابط النتائج.`,
        parameters: {
          type: 'object',
          properties: { campaign_id: { type: 'integer' }, registration: { type: 'boolean' }, results: { type: 'boolean' }, new_results_password: { type: 'boolean' } },
          required: ['campaign_id'],
        },
        prepare: async (ctx, a) => {
          const c = await this.campaign(ctx, a.campaign_id);
          const d: any = await this.campaigns.detail(ctx.user, c.id);
          const rows: [string, string][] = [];
          const payload: any = { campaignId: c.id };
          if (typeof a.registration === 'boolean') { payload.registration = a.registration; rows.push([`رابط تسجيل ${ctx.terms.leads}`, d.form ? yesNo(a.registration) : a.registration ? 'إنشاء وتشغيل' : 'غير موجود']); }
          if (typeof a.results === 'boolean' || a.new_results_password === true) {
            const on = a.results !== false;
            payload.results = on;
            payload.newPassword = !d.portal || a.new_results_password === true;
            rows.push(['رابط النتائج', d.portal ? yesNo(on) : on ? 'إنشاء وتشغيل' : 'غير موجود']);
            if (payload.newPassword && on) rows.push(['كلمة المرور', 'تُنشأ كلمة مرور جديدة وتظهر لك بعد التأكيد']);
          }
          if (!rows.length) return fail('حدد registration أو results');
          return { payload, summary: summary(`روابط حملة «${c.name}»`, rows) };
        },
        execute: async (user, t, p) => {
          const lines: string[] = [];
          const secret: string[] = [];
          if (typeof p.registration === 'boolean') {
            const r: any = await this.campaigns.setForm(user, p.campaignId, { enabled: p.registration });
            lines.push(p.registration ? `✓ رابط تسجيل ${t.leads}: ${r.form?.url ?? ''}` : '✓ أُوقف رابط التسجيل.');
          }
          if (typeof p.results === 'boolean') {
            const password = p.newPassword && p.results ? newPassword() : undefined;
            const r: any = await this.campaigns.setPortal(user, p.campaignId, { enabled: p.results, ...(password ? { password } : {}) });
            lines.push(p.results ? `✓ رابط النتائج: ${r.portal?.url ?? ''}` : '✓ أُوقف رابط النتائج.');
            if (password) secret.push(`كلمة مرور رابط النتائج: ${password}`);
            else if (p.results) {
              const pw = await this.campaigns.portalPassword(user, p.campaignId).catch(() => null);
              if (pw?.password) secret.push(`كلمة مرور رابط النتائج: ${pw.password}`);
            }
          }
          return { lines, secret, link: `/campaigns/${p.campaignId}` };
        },
      },
      {
        name: 'propose_sheet_poll', kind: 'sheet_poll', needs: ['uploads.manage'],
        description: (t) => `سحب الجديد الآن من شيتات Google المربوطة بحملة، بدل انتظار موعد السحب التالي.`,
        parameters: { type: 'object', properties: { campaign_id: { type: 'integer' } }, required: ['campaign_id'] },
        prepare: async (ctx, a) => {
          const c = await this.campaign(ctx, a.campaign_id);
          const list = (await this.sheets.listForCampaign(ctx.user, c.id)).filter((s) => s.enabled);
          if (!list.length) return fail('لا يوجد شيت مفعّل مربوط بهذه الحملة');
          return { payload: { campaignId: c.id, sheetIds: list.map((s) => s.id) }, summary: summary(`سحب الشيتات الآن — «${c.name}»`, list.map((s) => [s.label, `آخر سحب: ${s.lastPolledAt ? new Date(s.lastPolledAt as any).toISOString().slice(0, 16).replace('T', ' ') : '—'}`] as [string, string])) };
        },
        execute: async (user, t, p) => {
          const lines: string[] = [];
          for (const id of p.sheetIds) {
            const r: any = await this.sheets.pollNow(user, id);
            lines.push(r.status === 'ok' ? `✓ ${r.sheet?.label}: أُضيف ${r.added} ${t.lead}.` : `✗ ${r.sheet?.label}: ${r.message ?? 'تعذّر السحب'}`);
          }
          return { lines, link: `/campaigns/${p.campaignId}` };
        },
      },

      // ── distribution and the team
      {
        name: 'propose_call_center_links', kind: 'call_center_links', needs: ['leads.manage'],
        description: () => 'ربط موظف Call Center بحملاته: الأساسية (primary_campaign_id) والاحتياطية الأولى (secondary_campaign_id) والثانية (tertiary_campaign_id). أرسل الخانات التي تتغير فقط؛ clear لإفراغ خانات.',
        parameters: {
          type: 'object',
          properties: {
            user_id: { type: 'string' }, primary_campaign_id: { type: 'integer' }, secondary_campaign_id: { type: 'integer' }, tertiary_campaign_id: { type: 'integer' },
            clear: { type: 'array', items: { type: 'string', enum: ['primary', 'secondary', 'tertiary'] } },
          },
          required: ['user_id'],
        },
        prepare: async (ctx, a) => {
          const rep = await this.setter(ctx, a.user_id);
          const r: any = await this.links.assignments(ctx.user);
          const cur = r.reps.find((x: any) => x.id === rep.id);
          if (!cur) return fail('الموظف غير موجود في التوزيع');
          const clear = Array.isArray(a.clear) ? a.clear.map(String) : [];
          const dto: any = {};
          const rows: [string, string][] = [];
          let changed = false;
          for (const rank of RANKS) {
            const asked = posInt(a[`${rank}_campaign_id`]);
            const now = cur[`${rank}CampaignName`] ?? (cur[`${rank}DoctorName`] ? `كل حملات ${cur[`${rank}DoctorName`]}` : null);
            let next = now;
            if (asked) { next = (await this.campaign(ctx, asked)).name; dto[`${rank}CampaignId`] = asked; changed = true; }
            else if (clear.includes(rank)) { next = null; changed = changed || now !== null; }
            else if (cur[`${rank}CampaignId`]) dto[`${rank}CampaignId`] = cur[`${rank}CampaignId`];
            else if (cur[`${rank}DoctorId`]) dto[`${rank}DoctorId`] = cur[`${rank}DoctorId`]; // an older whole-doctor slot stays as it was
            rows.push([`الحملة ${RANK_AR[rank]}`, now === next ? next ?? '—' : `${now ?? '—'} ← ${next ?? '—'}`]);
          }
          if (!changed) return fail('لا يوجد تغيير في ربط الموظف');
          await checkDto(SetLinksDto, dto);
          return { payload: { userId: rep.id, dto }, summary: summary(`ربط ${rep.name} بالحملات`, rows) };
        },
        execute: async (user, _t, p) => {
          const r: any = await this.links.setLinks(user, p.userId, p.dto);
          const lines = ['✓ حُفظ ربط الموظف.'];
          for (const w of r?.warnings ?? []) lines.push(`⚠ ${w.message ?? w}`);
          return { lines, link: '/distribution' };
        },
      },
      {
        name: 'propose_move_leads', kind: 'move_leads', needs: ['leads.manage'],
        description: (t) => `نقل ${t.leads} مفتوحة من موظف (from_user_id) إلى موظف أو أكثر (to_user_ids)، أو إرجاعها إلى ${t.pool} (to_pool=true، للجديدة و«لم يرد» فقط). kinds اختياري: new, no_answer, interested, follow_up, booked. count اختياري.`,
        parameters: {
          type: 'object',
          properties: {
            from_user_id: { type: 'string' }, to_user_ids: { type: 'array', items: { type: 'string' } }, to_pool: { type: 'boolean' },
            kinds: { type: 'array', items: { type: 'string', enum: ['new', 'no_answer', 'interested', 'follow_up', 'booked'] } }, count: { type: 'integer' },
          },
          required: ['from_user_id'],
        },
        prepare: async (ctx, a) => {
          const from = await this.setter(ctx, a.from_user_id);
          const toPool = a.to_pool === true;
          const kinds = Array.isArray(a.kinds) ? [...new Set(a.kinds.map(String))].filter((k) => k in KINDS_AR) : [];
          if (toPool && kinds.some((k) => k !== 'new' && k !== 'no_answer')) return fail(`يرجع إلى ${ctx.terms.pool} الجديد و«لم يرد» فقط`);
          const to = toPool ? [] : await this.setters(ctx, uuids(a.to_user_ids).filter((id) => id !== from.id));
          if (!toPool && !to.length) return fail('حدد الموظف المستلم (to_user_ids) أو to_pool=true');
          const statuses = (toPool ? (kinds.length ? kinds : ['new', 'no_answer']) : kinds.length ? kinds : ['new', 'no_answer', 'interested', 'follow_up', 'booked'])
            .flatMap((k) => (k === 'interested' ? ['interested', 'very_interested'] : [k]));
          const [{ c }] = await this.ds.query(`SELECT COUNT(*) AS c FROM leads WHERE company_id = ? AND owner_user_id = ? AND status IN (${marks(statuses)})`, [ctx.companyId, from.id, ...statuses]);
          const available = Number(c);
          if (!available) return fail(`لا توجد لدى ${from.name} ${ctx.terms.leads} من هذا النوع`);
          const count = posInt(a.count);
          const moving = count ? Math.min(count, available) : available;
          return {
            payload: { fromUserId: from.id, toUserIds: to.map((x) => x.id), toPool, kinds: kinds.length ? kinds : undefined, count: count ?? undefined },
            summary: summary(toPool ? `إرجاع ${ctx.terms.leads} ${from.name} إلى ${ctx.terms.pool}` : `نقل ${ctx.terms.leads} من ${from.name}`, [
              ['من', from.name], ['إلى', toPool ? ctx.terms.pool : to.map((x) => x.name).join('، ')],
              ['النوع', kinds.length ? kinds.map((k) => KINDS_AR[k]).join('، ') : toPool ? 'الجديدة و«لم يرد»' : 'كل المفتوحة'], ['العدد', String(moving)],
            ]),
          };
        },
        execute: async (user, t, p) => {
          if (p.toPool) {
            const r: any = await this.distribution.returnToPool(user, { fromUserId: p.fromUserId, kinds: p.kinds, count: p.count });
            return { lines: [`✓ رجع ${r.returnedCount} ${t.lead} إلى ${t.pool}.`, ...(r.note ? [r.note] : [])], link: '/workload' };
          }
          const r: any = await this.distribution.redistribute(user, { fromUserId: p.fromUserId, toUserIds: p.toUserIds, kinds: p.kinds, count: p.count });
          return { lines: [`✓ نُقل ${r.movedCount} ${t.lead}: ${r.perRep.map((x: any) => `${x.name} (${x.count})`).join('، ')}.`], link: '/workload' };
        },
      },
      {
        name: 'propose_attendance', kind: 'attendance', needs: ['leads.manage'],
        description: () => 'تسجيل غياب أو إجازة أو إذن لموظف Call Center في يوم (الافتراضي اليوم). الإذن يحتاج from_time و to_time بصيغة HH:MM.',
        parameters: {
          type: 'object',
          properties: { user_id: { type: 'string' }, kind: { type: 'string', enum: ['absent', 'leave', 'permission'] }, date: { type: 'string' }, from_time: { type: 'string' }, to_time: { type: 'string' }, note: { type: 'string' } },
          required: ['user_id', 'kind'],
        },
        prepare: async (ctx, a) => {
          const rep = await this.setter(ctx, a.user_id);
          const dto = { userId: rep.id, kind: String(a.kind), date: isDay(a.date) ? a.date : cairoDay(), ...(a.kind === 'permission' ? { fromTime: str(a.from_time, 5) ?? undefined, toTime: str(a.to_time, 5) ?? undefined } : {}), ...(str(a.note, 500) ? { note: str(a.note, 500)! } : {}) };
          await checkDto(AttendanceDto, dto);
          if (dto.kind === 'permission' && (!dto.fromTime || !dto.toTime)) return fail('الإذن يحتاج وقت البداية والنهاية HH:MM');
          return {
            payload: dto,
            summary: summary(`تسجيل ${ATTENDANCE_AR[dto.kind]} لـ ${rep.name}`, [['اليوم', dto.date], ['النوع', ATTENDANCE_AR[dto.kind]], ...(dto.kind === 'permission' ? [['الوقت', `${dto.fromTime} - ${dto.toTime}`] as [string, string]] : []), ...(dto.note ? [['ملاحظة', dto.note] as [string, string]] : [])], ['لا تصله ليدز في هذا اليوم ولا يُحتسب عليه.']),
          };
        },
        execute: async (user, _t, p) => {
          await this.perf.record(user, p);
          return { lines: ['✓ سُجّل في الحضور والغياب.'], link: '/attendance' };
        },
      },
      {
        name: 'propose_target', kind: 'target', needs: ['leads.manage'],
        description: () => 'تحديد التارجت اليومي (عدد المكالمات calls_target و/أو دقائق المكالمات minutes_target) لموظف (user_id) أو للجميع (all=true).',
        parameters: { type: 'object', properties: { user_id: { type: 'string' }, all: { type: 'boolean' }, calls_target: { type: 'integer' }, minutes_target: { type: 'integer' } } },
        prepare: async (ctx, a) => {
          const calls = posInt(a.calls_target);
          const minutes = posInt(a.minutes_target);
          if (!calls && !minutes) return fail('حدد calls_target أو minutes_target');
          const all = a.all === true;
          const rep = all ? null : await this.setter(ctx, a.user_id);
          return {
            payload: { userId: rep?.id ?? null, callsTarget: calls, minutesTarget: minutes },
            summary: summary(`التارجت اليومي — ${rep ? rep.name : 'كل موظفي الـ Call Center'}`, [['المكالمات', calls ? String(calls) : '—'], ['الدقائق', minutes ? String(minutes) : '—']]),
          };
        },
        execute: async (user, _t, p) => {
          const dto = { callsTarget: p.callsTarget ?? null, minutesTarget: p.minutesTarget ?? null };
          if (p.userId) await this.perf.setTarget(user, p.userId, dto);
          else { const r: any = await this.perf.setTargetForAll(user, dto); return { lines: [`✓ حُفظ التارجت لـ ${r.updated} موظف.`], link: '/reps' }; }
          return { lines: ['✓ حُفظ التارجت.'], link: '/reps' };
        },
      },

      // ── units, services, accounts
      {
        name: 'propose_create_unit', kind: 'create_unit', needs: ['doctors.manage'],
        description: (t) => `إضافة ${t.unit} جديد: الاسم (مطلوب)، والتخصص، والمدينة، ورقم الهاتف، ورقم الواتساب.`,
        parameters: { type: 'object', properties: { name: { type: 'string' }, specialty: { type: 'string' }, city: { type: 'string' }, phone: { type: 'string' }, whatsapp: { type: 'string' } }, required: ['name'] },
        prepare: async (ctx, a) => {
          const dto: any = { name: str(a.name) };
          for (const k of ['specialty', 'city', 'phone', 'whatsapp'] as const) if (str(a[k], 150)) dto[k] = str(a[k], 150);
          await checkDto(CreateDoctorDto, dto);
          await this.limits.assertRoom(ctx.companyId, 'doctors', ctx.user);
          const [dup] = await this.ds.query('SELECT id FROM doctors WHERE company_id = ? AND name = ?', [ctx.companyId, dto.name]);
          return {
            payload: dto,
            summary: summary(`إضافة ${ctx.terms.unit}: ${dto.name}`, [['الاسم', dto.name], ...(['specialty', 'city', 'phone', 'whatsapp'] as const).filter((k) => dto[k]).map((k) => [{ specialty: 'التخصص', city: 'المدينة', phone: 'الهاتف', whatsapp: 'الواتساب' }[k], dto[k]] as [string, string])], dup ? [`يوجد ${ctx.terms.unit} بنفس الاسم بالفعل.`] : []),
          };
        },
        execute: async (user, t, p) => {
          const d: any = await this.doctors.create(user, p);
          return { lines: [`✓ أُضيف ${t.unit} «${d.name ?? p.name}».`], link: `/doctors/${d.id}` };
        },
      },
      {
        name: 'propose_service', kind: 'service', needs: ['services.manage'],
        description: (t) => `إضافة ${t.service} جديدة (name)، أو إيقاف/تشغيل ${t.service} موجودة (service_id و active).`,
        parameters: { type: 'object', properties: { name: { type: 'string' }, service_id: { type: 'integer' }, active: { type: 'boolean' } } },
        prepare: async (ctx, a) => {
          const sid = posInt(a.service_id);
          if (sid) {
            if (typeof a.active !== 'boolean') return fail('active مطلوبة مع service_id');
            const [s] = await this.ds.query('SELECT name, active FROM services WHERE company_id = ? AND id = ?', [ctx.companyId, sid]);
            if (!s) return fail(`${ctx.terms.service} غير موجودة`);
            return { payload: { serviceId: sid, active: a.active }, summary: summary(`${yesNo(a.active)} ${ctx.terms.service} «${s.name}»`, [['الحالة الآن', Number(s.active) ? 'مفعّلة' : 'متوقفة'], ['بعد التأكيد', a.active ? 'مفعّلة' : 'متوقفة']]) };
          }
          const dto = await checkDto(CreateServiceDto, { name: str(a.name) ?? '' });
          return { payload: { name: dto.name }, summary: summary(`إضافة ${ctx.terms.service}: ${dto.name}`, [['الاسم', dto.name]]) };
        },
        execute: async (user, t, p) => {
          const companyId = user.company_id!;
          if (p.serviceId) {
            await this.services.update(p.serviceId, { active: p.active }, companyId);
            return { lines: [p.active ? `✓ فُعّلت ${t.service}.` : `✓ أُوقفت ${t.service}.`], link: '/services' };
          }
          await this.services.create(companyId, { name: p.name });
          return { lines: [`✓ أُضيفت ${t.service} «${p.name}».`], link: '/services' };
        },
      },
      {
        name: 'propose_create_account', kind: 'create_account', needs: ['accounts.manage'],
        description: () => 'إنشاء حساب موظف جديد: الاسم والبريد الإلكتروني ورقم الهاتف (يدخل به التطبيق) والدور (sales = Call Center أو media_buyer). send_app=true يرسل له رابط تحميل التطبيق على بريده. كلمة المرور تُنشأ تلقائيًا وتظهر للمستخدم بعد التأكيد.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, role: { type: 'string', enum: ['sales', 'media_buyer'] }, send_app: { type: 'boolean' } },
          required: ['name', 'email', 'role'],
        },
        prepare: async (ctx, a) => {
          const role = String(a.role ?? 'sales');
          if (!(role in NEW_ACCOUNT_ROLES)) return fail('الدور المتاح: sales (Call Center) أو media_buyer. الأدوار الأخرى من صفحة الحسابات.');
          const dto: any = { name: str(a.name, 100), email: str(a.email)?.toLowerCase(), role, password: 'Placeholder1' };
          if (str(a.phone, 30)) dto.phone = str(a.phone, 30);
          await checkDto(CreateUserDto, dto);
          const [taken] = await this.ds.query('SELECT id FROM users WHERE email = ?', [dto.email]);
          if (taken) return fail('البريد الإلكتروني مسجّل لحساب آخر');
          await this.limits.assertRoom(ctx.companyId, 'users', ctx.user);
          const sendApp = a.send_app === true && role === 'sales';
          delete dto.password;
          return {
            payload: { ...dto, sendApp },
            summary: summary(`حساب جديد: ${dto.name}`, [['الاسم', dto.name], ['البريد', dto.email], ['الهاتف', dto.phone ?? '—'], ['الدور', NEW_ACCOUNT_ROLES[role]], ['إرسال التطبيق', sendApp ? 'نعم' : 'لا']], ['تُنشأ كلمة مرور وتظهر لك بعد التأكيد لتسلّمها للموظف.']),
          };
        },
        execute: async (user, _t, p, env?: ExecEnv) => {
          if (!(p.role in NEW_ACCOUNT_ROLES)) throw new BadRequestException('دور غير مسموح');
          const password = newPassword();
          const dto = await checkDto(CreateUserDto, { name: p.name, email: p.email, role: p.role, password, ...(p.phone ? { phone: p.phone } : {}) });
          const u: any = await this.users.create(dto, user);
          const lines = [`✓ أُنشئ حساب ${p.name} (${NEW_ACCOUNT_ROLES[p.role]}).`];
          if (p.sendApp) {
            try {
              await this.invites.send(u.id, user, env?.baseUrl ?? '');
              lines.push('✓ أُرسل رابط التطبيق إلى بريده.');
            } catch (e) {
              lines.push(`✗ لم يُرسل التطبيق: ${errText(e)}`);
            }
          }
          return { lines, secret: [`البريد: ${p.email}`, `كلمة المرور: ${password}`], link: '/accounts' };
        },
      },

      // ── leads
      {
        name: 'propose_update_lead', kind: 'update_lead', needs: ['leads.manage'],
        description: (t) => `تغيير حالة ${t.lead} (status_id من list_lead_statuses)، مع موعد متابعة remind_at 'YYYY-MM-DD HH:MM' (مطلوب مع «متابعة لاحقة»)، أو ${t.booking} booking_at مع حالة الحجز، أو ملاحظة notes.`,
        parameters: {
          type: 'object',
          properties: { lead_id: { type: 'integer' }, status_id: { type: 'integer' }, remind_at: { type: 'string' }, booking_at: { type: 'string' }, notes: { type: 'string' } },
          required: ['lead_id'],
        },
        prepare: async (ctx, a) => {
          const l = await this.lead(ctx, a.lead_id);
          const dto: any = {};
          const rows: [string, string][] = [[ctx.terms.lead, `${l.name} (${l.phone ?? ''})`], ['الحملة', l.campaign]];
          const sid = posInt(a.status_id);
          if (sid) {
            const [s] = await this.ds.query('SELECT label, kind FROM lead_statuses WHERE company_id = ? AND id = ? AND active = 1', [ctx.companyId, sid]);
            if (!s) return fail('الحالة غير موجودة (استخدم list_lead_statuses)');
            dto.status_id = sid;
            rows.push(['الحالة الجديدة', s.label]);
            if (s.kind === 'booked') {
              const at = wallTime(a.booking_at);
              if (!at) return fail('الحجز يحتاج booking_at بصيغة YYYY-MM-DD HH:MM');
              dto.booking = { scheduled_for: at };
              rows.push([`موعد ${ctx.terms.booking}`, at.replace('T', ' ')]);
            }
          }
          const remind = wallTime(a.remind_at);
          if (a.remind_at !== undefined && !remind) return fail('remind_at بصيغة YYYY-MM-DD HH:MM');
          if (remind) { dto.remind_at = remind; rows.push(['موعد المتابعة', remind.replace('T', ' ')]); }
          const notes = str(a.notes, 5000);
          if (notes) { dto.notes = notes; rows.push(['ملاحظة', notes.slice(0, 200)]); }
          if (Object.keys(dto).length === 0) return fail('لا يوجد تغيير');
          await checkDto(UpdateLeadDto, dto);
          return { payload: { leadId: l.id, dto }, summary: summary(`تعديل ${ctx.terms.lead}: ${l.name}`, rows) };
        },
        execute: async (user, t, p) => {
          await this.leads.update(user, p.leadId, await checkDto(UpdateLeadDto, p.dto));
          return { lines: [`✓ حُفظ ${t.lead}.`], link: `/leads/${p.leadId}` };
        },
      },
      {
        name: 'propose_create_lead', kind: 'create_lead', needs: ['leads.manage'],
        description: (t) => `إضافة ${t.lead} واحد يدويًا إلى حملة: الاسم والرقم (مطلوبان)، والواتساب، وملاحظة، و owner_user_id اختياري لموظف يتصل به (بدونه يدخل ${t.pool}).`,
        parameters: {
          type: 'object',
          properties: { campaign_id: { type: 'integer' }, name: { type: 'string' }, phone: { type: 'string' }, whatsapp: { type: 'string' }, notes: { type: 'string' }, owner_user_id: { type: 'string' } },
          required: ['campaign_id', 'name', 'phone'],
        },
        prepare: async (ctx, a) => {
          const c = await this.campaign(ctx, a.campaign_id);
          const owner = a.owner_user_id ? await this.setter(ctx, a.owner_user_id) : null;
          const dto: any = { campaign_id: c.id, name: str(a.name), phone: str(a.phone, 50) };
          if (str(a.whatsapp, 50)) dto.whatsapp_phone = str(a.whatsapp, 50);
          if (str(a.notes, 5000)) dto.notes = str(a.notes, 5000);
          if (owner) dto.owner_user_id = owner.id;
          await checkDto(CreateLeadDto, dto);
          return {
            payload: dto,
            summary: summary(`إضافة ${ctx.terms.lead}: ${dto.name}`, [['الاسم', dto.name], ['الرقم', dto.phone], ['الحملة', c.name], ['مع', owner?.name ?? ctx.terms.pool], ...(dto.notes ? [['ملاحظة', dto.notes.slice(0, 200)] as [string, string]] : [])]),
          };
        },
        execute: async (user, t, p) => {
          const l: any = await this.leads.create(user, await checkDto(CreateLeadDto, p));
          return { lines: [`✓ أُضيف ${t.lead} «${p.name}».`], link: l?.id ? `/leads/${l.id}` : '/leads' };
        },
      },
    ];
  }

  private async nameMap(list: string[]) {
    const u = [...new Set(list)];
    if (!u.length) return new Map<string, string>();
    const rows = await this.ds.query(`SELECT id, name FROM users WHERE id IN (${marks(u)})`, u);
    return new Map<string, string>(rows.map((r: any) => [r.id, r.name]));
  }
}

export type { Outcome };

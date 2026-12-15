import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { statusLabelsOf } from '../../modules/companies/industry/industries';
import { CallAnalyticsService } from '../call-analytics/call-analytics.service';
import { LinksService } from '../distribution/links.service';
import { DistributionService } from '../distribution/distribution.service';
import { DoctorReportService } from '../doctor-report/doctor-report.service';
import { LeadsService } from '../leads/leads.service';
import { OverdueService } from '../reports/overdue.service';
import { RepsReportService } from '../reports/reps-report.service';
import { Args, fail, isDay, isUuid, maskPhone, MAX_LIST, posInt, str, Tool, ToolCtx } from './assistant-common';

const take = <T>(a: T[] | undefined, n = 20) => (a ?? []).slice(0, n);

/**
 * The assistant's other read tools: leads, statuses, who works which campaign, workload, and the dashboard's reports.
 * Each calls the page's own service with the member's principal, so it sees exactly what that page shows them. Lead
 * phone numbers reach the model masked: it needs to tell people apart, never to have their numbers.
 */
@Injectable()
export class AssistantReads {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly leads: LeadsService,
    private readonly links: LinksService,
    private readonly distribution: DistributionService,
    private readonly overdue: OverdueService,
    private readonly repsReport: RepsReportService,
    private readonly unitReport: DoctorReportService,
    private readonly calls: CallAnalyticsService,
  ) {}

  tools(): Tool[] {
    return [
      {
        name: 'find_leads',
        needs: ['dashboard.view'],
        description: (t) => `البحث في ${t.leads} بالاسم أو الرقم، أو حسب الحالة أو الحملة أو الموظف. يرجع حتى 20 ${t.lead} (الأرقام مخفية جزئيًا).`,
        parameters: {
          type: 'object',
          properties: {
            search: { type: 'string', description: 'اسم أو رقم' },
            status: { type: 'string', description: 'new, no_answer, interested, very_interested, follow_up, booked, examined, no_show, not_interested, unreachable (يمكن أكثر من واحدة مفصولة بفاصلة)' },
            campaign_id: { type: 'integer' },
            unit_id: { type: 'integer' },
            owner_user_id: { type: 'string', description: 'معرّف الموظف، أو none للمخزون' },
            from: { type: 'string' }, to: { type: 'string' },
          },
        },
        run: (ctx, a) => this.findLeads(ctx, a),
      },
      {
        name: 'lead_details',
        needs: ['dashboard.view'],
        description: (t) => `بيانات ${t.lead} واحد وتاريخه: المكالمات ونتائجها، والتحويلات بين الموظفين، والمتابعات، و${t.bookings}.`,
        parameters: { type: 'object', properties: { lead_id: { type: 'integer' } }, required: ['lead_id'] },
        run: (ctx, a) => this.leadDetails(ctx, a),
      },
      {
        name: 'list_lead_statuses',
        needs: ['dashboard.view'],
        description: () => 'حالات العملاء الخاصة بالشركة (المعرّف والاسم والنوع)، لاختيار حالة عند تغيير حالة عميل.',
        parameters: { type: 'object', properties: {} },
        run: (ctx) => this.statuses(ctx),
      },
      {
        name: 'call_center_links',
        needs: ['leads.manage'],
        description: () => 'من يسحب من أي حملة: لكل موظف Call Center حملته الأساسية والاحتياطية الأولى والثانية، وليدز اليوم، وهل هو غائب اليوم، وكم ليد ينتظر في كل حملة.',
        parameters: { type: 'object', properties: {} },
        run: (ctx) => this.assignments(ctx),
      },
      {
        name: 'workload',
        needs: ['leads.manage'],
        description: (t) => `حمل العمل: عدد ${t.leads} المفتوحة لدى كل موظف حسب الحالة، وما ينتظر في ${t.pool}.`,
        parameters: { type: 'object', properties: {} },
        run: (ctx) => this.workload(ctx),
      },
      {
        name: 'overdue_leads',
        needs: ['dashboard.view'],
        description: (t) => `${t.leads} المتأخرة التي فات موعد متابعتها دون إغلاق، ومن المسؤول عنها.`,
        parameters: { type: 'object', properties: { campaign_id: { type: 'integer' }, unit_id: { type: 'integer' }, rep_id: { type: 'string' } } },
        run: (ctx, a) => this.overdueLeads(ctx, a),
      },
      {
        name: 'unit_report',
        needs: ['dashboard.view'],
        description: (t) => `تقرير ${t.unit} في فترة (الافتراضي من أول الشهر حتى اليوم): ${t.leads} حسب الحالة، و${t.bookings} و${t.visits}، ونتائج كل حملة.`,
        parameters: { type: 'object', properties: { unit_id: { type: 'integer' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['unit_id'] },
        run: (ctx, a) => this.unit(ctx, a),
      },
      {
        name: 'rep_report',
        needs: ['reports.view'],
        description: () => 'تقرير موظف Call Center: شهري (month بصيغة YYYY-MM) أو يومي بين تاريخين (from, to): المكالمات والنتائج والحالات.',
        parameters: { type: 'object', properties: { user_id: { type: 'string' }, month: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['user_id'] },
        run: (ctx, a) => this.rep(ctx, a),
      },
      {
        name: 'call_analytics',
        needs: ['leads.manage'],
        description: () => 'تحليلات مكالمات الفريق في فترة: الإجمالي، المُجاب، نسبة الرد، متوسط المدة، أفضل ساعة للاتصال، وأرقام كل موظف.',
        parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, rep_id: { type: 'string' }, campaign_id: { type: 'integer' } } },
        run: (ctx, a) => this.analytics(ctx, a),
      },
    ];
  }

  private async findLeads(ctx: ToolCtx, a: Args) {
    const owner = a.owner_user_id === 'none' ? 'none' : isUuid(a.owner_user_id) ? a.owner_user_id : undefined;
    const r = await this.leads.list(ctx.user, {
      q: str(a.search, 60) ?? undefined, status: str(a.status, 200)?.replace(/\s+/g, '') ?? undefined,
      campaign_id: posInt(a.campaign_id) ?? undefined, doctor_id: posInt(a.unit_id) ?? undefined, owner,
      from: isDay(a.from) ? a.from : undefined, to: isDay(a.to) ? a.to : undefined, limit: 20,
    });
    const labels: Record<string, string> = statusLabelsOf(ctx.terms);
    return {
      total: r.total,
      leads: r.leads.map((l: any) => ({
        id: l.id, name: l.name, phone: maskPhone(l.phone), status: l.status_label ?? labels[l.status] ?? l.status, campaign: l.campaign_name,
        unit: l.doctor_name, holder: l.owner_name ?? 'المخزون', created: l.created_at ? new Date(l.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  private async leadDetails(ctx: ToolCtx, a: Args) {
    const id = posInt(a.lead_id);
    if (!id) return fail('lead_id مطلوب');
    const l: any = await this.leads.get(ctx.user, id);
    const events: any[] = await this.leads.activity(ctx.user, id);
    const labels: Record<string, string> = statusLabelsOf(ctx.terms);
    return {
      id: l.id, name: l.name, phone: maskPhone(l.phone), status: labels[l.status] ?? l.status, campaign: l.campaign_name, unit: l.doctor_name,
      holder: l.owner_name ?? 'المخزون', notes: str(l.notes, 500), created: l.created_at,
      history: take(events, 25).map((e) => ({ ...e, label: e.label ?? (e.outcome ? labels[e.outcome] ?? e.outcome : undefined) })),
      page: `/leads/${l.id}`,
    };
  }

  private async statuses(ctx: ToolCtx) {
    const rows = await this.ds.query('SELECT id, label, kind FROM lead_statuses WHERE company_id = ? AND active = 1 ORDER BY sort_order, id', [ctx.companyId]);
    return { statuses: rows.map((r: any) => ({ id: Number(r.id), name: r.label, kind: r.kind })) };
  }

  private async assignments(ctx: ToolCtx) {
    const r: any = await this.links.assignments(ctx.user);
    return {
      campaigns: take(r.campaigns, MAX_LIST).map((c: any) => ({ id: c.id, name: c.name, unit: c.doctorName, waiting: c.waiting })),
      call_center: take(r.reps, MAX_LIST).map((x: any) => ({
        id: x.id, name: x.name, away_today: x.away, leads_today: x.leadsToday,
        primary: x.primaryCampaignName ?? x.primaryDoctorName, secondary: x.secondaryCampaignName ?? x.secondaryDoctorName, tertiary: x.tertiaryCampaignName ?? x.tertiaryDoctorName,
      })),
    };
  }

  private async workload(ctx: ToolCtx) {
    const r: any = await this.distribution.workload(ctx.user);
    const text = JSON.stringify(r);
    return text.length > 6000 ? JSON.parse(JSON.stringify(r, (k, v) => (Array.isArray(v) ? v.slice(0, 30) : v))) : r;
  }

  private async overdueLeads(ctx: ToolCtx, a: Args) {
    const r: any = await this.overdue.list(ctx.user, {
      campaignId: posInt(a.campaign_id) ? String(posInt(a.campaign_id)) : undefined, doctorId: posInt(a.unit_id) ? String(posInt(a.unit_id)) : undefined,
      repId: isUuid(a.rep_id) ? a.rep_id : undefined,
    });
    const byRep = new Map<string, number>();
    for (const l of r.leads) byRep.set(l.repName ?? '—', (byRep.get(l.repName ?? '—') ?? 0) + 1);
    return {
      total: r.leads.length, more_than_shown: r.truncated, follow_up_days: r.windowDays,
      by_call_center: [...byRep.entries()].map(([name, count]) => ({ name, count })).sort((x, y) => y.count - x.count),
      leads: take(r.leads, 20).map((l: any) => ({ id: l.id, name: l.name, phone: maskPhone(l.phone), status: l.status, holder: l.repName, unit: l.doctorName, claimed: l.claimed_at })),
    };
  }

  private async unit(ctx: ToolCtx, a: Args) {
    const id = posInt(a.unit_id);
    if (!id) return fail('unit_id مطلوب');
    const r: any = await this.unitReport.build(ctx.user, id, { from: isDay(a.from) ? a.from : undefined, to: isDay(a.to) ? a.to : undefined, ai: '0' });
    return {
      period: r.period, unit: r.doctor?.name,
      leads: { total: r.leads.total, returned: r.leads.returned, by_status: r.leads.byStatus.map((s: any) => ({ status: s.label, count: s.n, pct: s.pct })), by_source: r.leads.bySource },
      bookings: r.bookings, cases: { examined: r.cases?.examined, started: r.cases?.started }, funnel: r.funnel,
      campaigns: take(r.campaigns, 15), page: `/doctor-report`,
    };
  }

  private async rep(ctx: ToolCtx, a: Args) {
    if (!isUuid(a.user_id)) return fail('user_id مطلوب (من list_call_center)');
    const labels: Record<string, string> = statusLabelsOf(ctx.terms);
    if (isDay(a.from) || isDay(a.to)) {
      const r: any = await this.repsReport.daily(ctx.user, a.user_id, isDay(a.from) ? a.from : undefined, isDay(a.to) ? a.to : undefined);
      return JSON.parse(JSON.stringify(r, (k, v) => (k === 'phone' ? undefined : Array.isArray(v) ? v.slice(0, 40) : v)));
    }
    const month = typeof a.month === 'string' && /^\d{4}-\d{2}$/.test(a.month) ? a.month : undefined;
    const r: any = await this.repsReport.monthly(ctx.user, a.user_id, month);
    return {
      name: r.rep?.name, month: r.month, total_outcomes: r.totalCalls,
      by_status: (r.statusBreakdown ?? []).map((s: any) => ({ status: labels[s.status] ?? s.status, count: s.c })),
      units: r.doctors, daily: take(r.dailyTotals, 31),
    };
  }

  private async analytics(ctx: ToolCtx, a: Args) {
    const r: any = await this.calls.analytics(ctx.user, {
      from: isDay(a.from) ? a.from : undefined, to: isDay(a.to) ? a.to : undefined, repId: isUuid(a.rep_id) ? a.rep_id : undefined,
      campaignId: posInt(a.campaign_id) ? String(posInt(a.campaign_id)) : undefined,
    });
    return {
      from: r.from, to: r.to, kpi: r.kpi, best_hour: r.bestHour,
      call_center: take(r.setters, 30).map((x: any) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'phone' ? undefined : v)))),
      by_day: take(r.byDay, 31),
    };
  }
}

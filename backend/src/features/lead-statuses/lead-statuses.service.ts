import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { LeadStatusDef, STATUS_KINDS, type StatusKind } from '../../domain/core/lead-status.entity';
import { effectiveProfile } from '../../modules/companies/industry/industries';

export const MAX_STATUSES = 30;
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** What each kind does, in the words the settings page shows next to it. */
export const KIND_HELP: Record<StatusKind, { label: string; help: string }> = {
  very_interested: { label: 'مهتم جدًا', help: 'يبقى مع الـ Call Center ويُتابَع حتى الحجز' },
  interested: { label: 'مهتم', help: 'يبقى مع الـ Call Center ويُتابَع' },
  follow_up: { label: 'متابعة بموعد', help: 'يطلب من الـ Call Center موعدًا للاتصال مرة أخرى' },
  no_answer: { label: 'لم يرد', help: 'يُعاد الاتصال به حسب سياسة المكالمات' },
  unreachable: { label: 'إغلاق: تعذّر الوصول', help: 'يُغلق بعد استنفاد المحاولات' },
  not_interested: { label: 'إغلاق: غير مهتم', help: 'يُغلق كنتيجة سلبية' },
  won: { label: 'إغلاق: نجاح', help: 'يُغلق كنجاح (صفقة أو خطة اكتملت) دون حجز' },
};

export interface StatusView { id: number; label: string; kind: StatusKind; color: string | null; active: boolean; sortOrder: number }
const view = (s: LeadStatusDef): StatusView => ({ id: Number(s.id), label: s.label, kind: s.kind, color: s.color, active: !!s.active, sortOrder: s.sort_order });

/**
 * A company's own lead statuses. A company that never set any starts from its current status words (one per kind,
 * written the first time anyone asks), so the Setter's buttons look the same until the owner changes them.
 */
@Injectable()
export class LeadStatusesService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async seed(em: EntityManager, companyId: string) {
    const [company] = await em.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
    const t = effectiveProfile(company?.industry, company?.terms, company?.features).terms as Record<string, string>;
    const defaults: [StatusKind, string, string][] = [
      ['very_interested', t.status_very_interested || 'مهتم جدًا', '#059669'],
      ['interested', t.status_interested || 'مهتم', '#0d9488'],
      ['follow_up', t.status_follow_up || 'متابعة لاحقة', '#7c3aed'],
      ['no_answer', t.status_no_answer || 'لم يرد', '#b45309'],
      ['not_interested', t.status_not_interested || 'غير مهتم', '#b91c1c'],
    ];
    for (const [i, [kind, label, color]] of defaults.entries()) {
      await em.getRepository(LeadStatusDef).insert({ company_id: companyId, label: label.slice(0, 60), kind, color, sort_order: i, active: true });
    }
  }

  /** Every status of the company, seeding the defaults the first time. */
  async all(companyId: string): Promise<StatusView[]> {
    return this.ds.transaction(async (em) => {
      let rows = await em.getRepository(LeadStatusDef).find({ where: { company_id: companyId }, order: { sort_order: 'ASC', id: 'ASC' } });
      if (!rows.length) {
        await em.query('SELECT id FROM companies WHERE id = ? FOR UPDATE', [companyId]); // two first readers seed once
        rows = await em.getRepository(LeadStatusDef).find({ where: { company_id: companyId } });
        if (!rows.length) await this.seed(em, companyId);
        rows = await em.getRepository(LeadStatusDef).find({ where: { company_id: companyId }, order: { sort_order: 'ASC', id: 'ASC' } });
      }
      return rows.map(view);
    });
  }

  async active(companyId: string) {
    return (await this.all(companyId)).filter((s) => s.active);
  }

  async list(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    return { statuses: await this.all(companyId), kinds: STATUS_KINDS.map((k) => ({ key: k, ...KIND_HELP[k] })), max: MAX_STATUSES };
  }

  /**
   * Saves the list as given, in its order. A status left out that leads already carry is switched off (its counts stay
   * readable in the results); one never used is deleted.
   */
  async save(user: TenantPrincipal, input: { id?: number | null; label: string; kind: string; color?: string | null; active?: boolean }[]) {
    const companyId = tenantScope(user) as string;
    const list = (input ?? []).map((s) => ({ id: s.id ? Number(s.id) : null, label: String(s.label ?? '').trim(), kind: String(s.kind ?? ''), color: s.color ?? null, active: s.active !== false }));
    if (!list.filter((s) => s.active).length) throw new BadRequestException('يجب أن تبقى حالة واحدة مفعّلة على الأقل');
    if (list.length > MAX_STATUSES) throw new BadRequestException(`الحد الأقصى ${MAX_STATUSES} حالة`);
    const seen = new Set<string>();
    for (const s of list) {
      if (s.label.length < 2 || s.label.length > 60) throw new BadRequestException('اسم كل حالة يجب أن يكون بين حرفين و60 حرفًا');
      if (!(STATUS_KINDS as readonly string[]).includes(s.kind)) throw new BadRequestException(`نوع الحالة «${s.label}» غير صحيح`);
      if (s.color && !COLOR.test(s.color)) throw new BadRequestException(`لون الحالة «${s.label}» غير صحيح`);
      const key = s.label.toLowerCase();
      if (seen.has(key)) throw new BadRequestException(`الحالة «${s.label}» مكررة`);
      seen.add(key);
    }
    if (!list.some((s) => s.active && s.kind === 'no_answer')) throw new BadRequestException('يجب وجود حالة مفعّلة من نوع «لم يرد»');

    await this.ds.transaction(async (em) => {
      await this.all(companyId); // seeds first, so ids sent back from the page exist
      const repo = em.getRepository(LeadStatusDef);
      const existing = await repo.find({ where: { company_id: companyId } });
      const keep = new Set<number>();
      for (const [i, s] of list.entries()) {
        const row = s.id ? existing.find((e) => Number(e.id) === s.id) : undefined;
        if (row) {
          await repo.update({ company_id: companyId, id: row.id }, { label: s.label, kind: s.kind as StatusKind, color: s.color, active: s.active, sort_order: i });
          keep.add(Number(row.id));
        } else {
          await repo.insert({ company_id: companyId, label: s.label, kind: s.kind as StatusKind, color: s.color, active: s.active, sort_order: i });
        }
      }
      for (const e of existing) {
        if (keep.has(Number(e.id))) continue;
        const [{ n }] = await em.query(
          'SELECT (SELECT COUNT(*) FROM leads WHERE company_id = ? AND status_id = ?) + (SELECT COUNT(*) FROM call_results WHERE company_id = ? AND status_id = ?) AS n',
          [companyId, e.id, companyId, e.id],
        );
        if (Number(n) > 0) await repo.update({ company_id: companyId, id: e.id }, { active: false, sort_order: 1000 + Number(e.id) });
        else await repo.delete({ company_id: companyId, id: e.id });
      }
    });
    return this.list(user);
  }

  /** The active status a rep picked, or a refusal in words. */
  async pick(companyId: string, raw: unknown): Promise<StatusView> {
    const id = Number(raw);
    const s = Number.isInteger(id) && id > 0 ? (await this.active(companyId)).find((x) => x.id === id) : undefined;
    if (!s) throw new BadRequestException('هذه الحالة غير موجودة أو أُوقفت. حدّث التطبيق وأعد المحاولة.');
    return s;
  }
}

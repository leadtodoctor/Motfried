import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { effectiveProfile } from '../../modules/companies/industry/industries';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };

export interface OnboardingStep { key: string; label: string; required: boolean; done: boolean; warn?: string | null; detail: string }

/**
 * Where a unit (doctor, branch, project...) stands on the way to being fully set up: the sheet its leads come in from, the
 * messages reps send, the reps who pull its leads, and its public links. Worked out from the data each time, never stored as
 * progress, so the checklist can never say "done" for a sheet someone has since unlinked. Required steps are the ones without
 * which leads go nowhere (no sheet: none arrive; no rep: they sit in the pool unclaimed).
 */
@Injectable()
export class OnboardingService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async features(companyId: string) {
    const [c] = await this.ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
    return effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).features;
  }

  private async of(companyId: string, d: { id: number; name: string; teamId: number | null; slug: string | null }, links: boolean) {
    const one = async (sql: string, args: unknown[]) => (await this.ds.query(sql, args)) as any[];
    const sheets = await one('SELECT enabled, last_status AS lastStatus, total_added AS added FROM doctor_sheets WHERE company_id = ? AND doctor_id = ?', [companyId, d.id]);
    const [{ n: messages }] = await one('SELECT COUNT(*) AS n FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, d.id]);
    const reps = await one(
      `SELECT DISTINCT u.name FROM user_doctors ud JOIN users u ON u.id = ud.user_id JOIN company_memberships cm ON cm.company_id = ud.company_id AND cm.user_id = ud.user_id
       WHERE ud.company_id = ? AND ud.doctor_id = ? AND cm.status = 'active' AND u.status IN ('active','pending') ORDER BY u.name`, [companyId, d.id]);
    // teams are gone: the basics are a way to reach the doctor (a phone or WhatsApp number) and what they do
    const [info] = await one('SELECT specialty, phone, whatsapp FROM doctors WHERE company_id = ? AND id = ?', [companyId, d.id]);
    const reachable = Boolean(info?.phone || info?.whatsapp);
    const portal = links ? (await one('SELECT enabled FROM clinic_portals WHERE company_id = ? AND doctor_id = ?', [companyId, d.id]))[0] : null;

    const failed = sheets.some((s) => s.lastStatus === 'error');
    const added = sheets.reduce((sum, s) => sum + Number(s.added || 0), 0);
    const steps: OnboardingStep[] = [
      {
        key: 'basics', label: 'البيانات الأساسية', required: true, done: reachable,
        detail: reachable ? [info?.specialty, info?.phone || info?.whatsapp].filter(Boolean).join(' · ') : 'لا يوجد رقم تليفون أو واتساب',
      },
      {
        key: 'sheet', label: 'ربط الشيت', required: true, done: sheets.length > 0,
        warn: failed ? 'آخر فحص للشيت فشل' : sheets.length && !sheets.some((s) => Number(s.enabled)) ? 'الفحص متوقف' : null,
        detail: sheets.length ? `${sheets.length} لينك · ${added} ليد دخل` : 'مفيش شيت مربوط',
      },
      { key: 'messages', label: 'الرسايل الجاهزة', required: false, done: Number(messages) > 0, detail: Number(messages) ? `${Number(messages)} رسالة` : 'مفيش رسايل' },
      { key: 'reps', label: 'تعيين Setter', required: true, done: reps.length > 0, detail: reps.length ? reps.map((r) => r.name).join('، ') : 'مفيش Setter مربوط' },
    ];
    if (links) {
      steps.push({
        key: 'portal', label: 'اللينك العام والبوابة', required: false, done: Boolean(d.slug && portal),
        detail: [d.slug ? `/dr/${d.slug}` : 'مفيش لينك', portal ? (Number(portal.enabled) ? 'البوابة شغالة' : 'البوابة موقوفة') : 'مفيش بوابة'].join(' · '),
      });
    }
    const missing = steps.filter((s) => !s.done);
    return { doctorId: d.id, doctorName: d.name, teamId: d.teamId, steps, missingCount: missing.length, missingRequired: missing.filter((s) => s.required).length, complete: missing.length === 0 };
  }

  private row(r: any) { return { id: Number(r.id), name: r.name as string, teamId: r.teamId == null ? null : Number(r.teamId), slug: (r.slug ?? null) as string | null }; }

  async one(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const [d] = await this.ds.query('SELECT id, name, team_id AS teamId, slug FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الدكتور ده مش موجود');
    const x = this.row(d);
    if (!hasPermission(user, 'scope.all_teams') && (x.teamId == null || x.teamId !== Number(user.team_id))) throw new ForbiddenException('الدكتور ده مش من فريقك');
    const f = await this.features(companyId);
    return this.of(companyId, x, Boolean(f.unit_portal || f.public_form));
  }

  /** Every working unit's checklist in one call - for the "ناقص كام" badge on each row. */
  async all(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    const all = hasPermission(user, 'scope.all_teams');
    const rows: any[] = await this.ds.query(
      `SELECT id, name, team_id AS teamId, slug FROM doctors WHERE company_id = ? AND active = 1 ${all ? '' : 'AND team_id <=> ?'} ORDER BY id`,
      all ? [companyId] : [companyId, user.team_id ?? null]);
    const f = await this.features(companyId);
    const links = Boolean(f.unit_portal || f.public_form);
    const doctors = [];
    for (const r of rows) doctors.push(await this.of(companyId, this.row(r), links));
    return { doctors };
  }
}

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
    const [{ n: ownMessages }] = await one('SELECT COUNT(*) AS n FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, d.id]);
    // a campaign of this unit that has messages covers it too: its own wording for this unit, or the campaign's general ones
    const [{ n: campaignMessages }] = await one(
      `SELECT COUNT(*) AS n FROM campaign_messages m JOIN campaigns c ON c.company_id = m.company_id AND c.id = m.campaign_id
        WHERE m.company_id = ? AND (m.doctor_id = ? OR (m.doctor_id IS NULL AND (c.doctor_id = ? OR c.all_doctors = 1
          OR EXISTS (SELECT 1 FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?))))`,
      [companyId, d.id, d.id, d.id]);
    const messages = Number(ownMessages) + Number(campaignMessages);
    // a campaign of this unit (its own, or one it shares) with a registration link that takes sign-ups
    const [{ n: forms }] = links ? await one(
      `SELECT COUNT(*) AS n FROM campaigns c WHERE c.company_id = ? AND c.form_slug IS NOT NULL AND c.form_enabled = 1 AND (c.doctor_id = ? OR c.all_doctors = 1
         OR EXISTS (SELECT 1 FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?))`,
      [companyId, d.id, d.id]) : [{ n: 0 }];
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
        detail: reachable ? [info?.specialty, info?.phone || info?.whatsapp].filter(Boolean).join(' · ') : 'لا يوجد رقم هاتف أو واتساب',
      },
      {
        key: 'messages', label: 'الرسائل الجاهزة', required: false, done: messages > 0,
        detail: messages ? [Number(ownMessages) ? `${Number(ownMessages)} رسالة خاصة به` : null, Number(campaignMessages) ? `${Number(campaignMessages)} رسالة في حملاته` : null].filter(Boolean).join(' · ') : 'لا توجد رسائل',
      },
      { key: 'reps', label: 'تعيين Call Center', required: true, done: reps.length > 0, detail: reps.length ? reps.map((r) => r.name).join('، ') : 'لا يوجد موظف Call Center مرتبط' },
    ];
    if (links) {
      steps.push({
        key: 'portal', label: 'الرابط العام وصفحة العيادة', required: false, done: Boolean((d.slug || Number(forms) > 0) && portal),
        detail: [d.slug ? `/dr/${d.slug}` : Number(forms) ? null : 'لا يوجد رابط تسجيل', Number(forms) ? `رابط تسجيل في ${Number(forms)} حملة` : null, portal ? (Number(portal.enabled) ? 'صفحة العيادة مفعّلة' : 'صفحة العيادة متوقفة') : 'لا توجد صفحة عيادة'].filter(Boolean).join(' · '),
      });
    }
    const missing = steps.filter((s) => !s.done);
    return { doctorId: d.id, doctorName: d.name, teamId: d.teamId, steps, missingCount: missing.length, missingRequired: missing.filter((s) => s.required).length, complete: missing.length === 0 };
  }

  private row(r: any) { return { id: Number(r.id), name: r.name as string, teamId: r.teamId == null ? null : Number(r.teamId), slug: (r.slug ?? null) as string | null }; }

  async one(user: TenantPrincipal, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const [d] = await this.ds.query('SELECT id, name, team_id AS teamId, slug FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (!d) throw new NotFoundException('الطبيب غير موجود');
    const x = this.row(d);
    if (!hasPermission(user, 'scope.all_teams') && (x.teamId == null || x.teamId !== Number(user.team_id))) throw new ForbiddenException('الطبيب ليس من فريقك');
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

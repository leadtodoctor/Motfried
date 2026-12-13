import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { OWNER_KEY } from '../../modules/rbac/permissions.catalogue';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { archiveLeads } from '../../domain/core/lead-archive';
import { GENERAL_NAME, GENERAL_NAMES } from '../campaigns/campaigns.service';

type Q = Pick<EntityManager, 'query'> | DataSource;

export interface DeletedCampaign { id: number; name: string; leads: number; bookings: number; sheets: number }
export interface KeptCampaign { id: number; name: string; reason: string; otherDoctors: string[]; leadsArchived: number }

export interface DoctorDeletePlan {
  doctor: { id: number; name: string };
  deleted: DeletedCampaign[];
  kept: KeptCampaign[];
  totals: { leads: number; bookings: number; calls: number; recordings: number; sheets: number; uploads: number };
  /** Leads booked with this doctor in campaigns that stay (shared, general): archived; the other doctors' leads are not touched. */
  leadsArchivedElsewhere: number;
  setterLinks: number;
  finance: { cases: number; collections: number; hasTerms: boolean };
}

const n = (v: unknown) => Number(v ?? 0) || 0;
const marks = (ids: unknown[]) => ids.map(() => '?').join(',');

/**
 * Deletes a doctor for good, with every campaign that is only theirs: its sheets, messages, Setter links and results page.
 * Leads are never deleted: every lead of this doctor is archived (restorable, with its calls, bookings and recordings);
 * those of the deleted campaigns move to «ليدز عامة».
 *
 * A campaign that has another doctor too (several doctors, or "all doctors") is never deleted: the doctor is taken off
 * it, and only the leads booked with this doctor there are archived; the other doctors' leads are not touched.
 *
 * The accounts' cases (employees' visits and bonuses) stay, with the clinic's name written on them, so past salaries
 * and bonuses do not change; the clinic's own contract and collections go with it.
 */
@Injectable()
export class DoctorDeleteService {
  private readonly log = new Logger('DoctorDelete');

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Only the company's CRM Admin (owner), inside their own company. */
  private companyOf(user: TenantPrincipal): string {
    const companyId = tenantScope(user);
    if (!companyId || user.view_as) throw new ForbiddenException('الحذف النهائي متاح لمدير الشركة فقط');
    if (user.role !== OWNER_KEY || !hasPermission(user, 'doctors.manage')) {
      throw new ForbiddenException({ message: 'الحذف النهائي متاح لمدير الشركة (CRM Admin) فقط', code: 'OWNER_ONLY' });
    }
    return companyId;
  }

  private async doctorOf(q: Q, companyId: string, id: number, lock = false) {
    const [d] = await q.query(`SELECT id, name FROM doctors WHERE company_id = ? AND id = ?${lock ? ' FOR UPDATE' : ''}`, [companyId, id]);
    if (!d) throw new NotFoundException(`Doctor ${id} not found`);
    return { id: Number(d.id), name: String(d.name) };
  }

  /** Splits the campaigns this doctor is on: only theirs (deleted) and shared with another doctor (kept). */
  private async campaignsOf(q: Q, companyId: string, doctorId: number) {
    const rows: any[] = await q.query(
      `SELECT c.id, c.name, c.doctor_id AS doctorId, c.all_doctors AS allDoctors,
              (SELECT COUNT(*) FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id <> ?) AS others,
              (SELECT COUNT(*) FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?) AS mine
         FROM campaigns c
        WHERE c.company_id = ?
          AND (c.doctor_id = ? OR c.all_doctors = 1
               OR EXISTS (SELECT 1 FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?)
               OR EXISTS (SELECT 1 FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id AND l.doctor_id = ?))
        ORDER BY c.id`,
      [doctorId, doctorId, companyId, doctorId, doctorId, doctorId],
    );
    const own: { id: number; name: string }[] = [];
    const shared: { id: number; name: string; allDoctors: boolean }[] = [];
    for (const r of rows) {
      const id = Number(r.id);
      const all = !!Number(r.allDoctors);
      const onlyMine = !all && (Number(r.doctorId) === doctorId || (r.doctorId == null && n(r.mine) > 0 && n(r.others) === 0));
      if (onlyMine) own.push({ id, name: r.name });
      else if (all || n(r.mine) > 0 || r.doctorId != null || n(r.others) > 0) shared.push({ id, name: r.name, allDoctors: all });
    }
    return { own, shared };
  }

  async preview(user: TenantPrincipal, doctorId: number): Promise<DoctorDeletePlan> {
    const companyId = this.companyOf(user);
    return this.plan(this.ds, companyId, doctorId);
  }

  private async plan(q: Q, companyId: string, doctorId: number): Promise<DoctorDeletePlan> {
    const doctor = await this.doctorOf(q, companyId, doctorId);
    const { own, shared } = await this.campaignsOf(q, companyId, doctorId);
    const ownIds = own.map((c) => c.id);

    const deleted: DeletedCampaign[] = [];
    const totals = { leads: 0, bookings: 0, calls: 0, recordings: 0, sheets: 0, uploads: 0 };
    if (ownIds.length) {
      const per: any[] = await q.query(
        `SELECT c.id,
                (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id) AS leads,
                (SELECT COUNT(*) FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id WHERE l.company_id = c.company_id AND l.campaign_id = c.id) AS bookings,
                (SELECT COUNT(*) FROM doctor_sheets s WHERE s.company_id = c.company_id AND s.campaign_id = c.id) AS sheets
           FROM campaigns c WHERE c.company_id = ? AND c.id IN (${marks(ownIds)})`,
        [companyId, ...ownIds],
      );
      const byId = new Map(per.map((r) => [Number(r.id), r]));
      for (const c of own) {
        const r = byId.get(c.id);
        deleted.push({ id: c.id, name: c.name, leads: n(r?.leads), bookings: n(r?.bookings), sheets: n(r?.sheets) });
      }
      totals.leads = deleted.reduce((s, c) => s + c.leads, 0);
      totals.bookings = deleted.reduce((s, c) => s + c.bookings, 0);
      totals.sheets = deleted.reduce((s, c) => s + c.sheets, 0);
      const inOwn = `l.company_id = ? AND l.campaign_id IN (${marks(ownIds)})`;
      const [calls] = await q.query(`SELECT COUNT(*) AS n FROM call_log_entries x JOIN leads l ON l.company_id = x.company_id AND l.id = x.lead_id WHERE ${inOwn}`, [companyId, ...ownIds]);
      const [recs] = await q.query(`SELECT COUNT(*) AS n FROM call_recordings x JOIN leads l ON l.company_id = x.company_id AND l.id = x.lead_id WHERE ${inOwn}`, [companyId, ...ownIds]);
      const [ups] = await q.query(`SELECT COUNT(*) AS n FROM uploads WHERE company_id = ? AND campaign_id IN (${marks(ownIds)})`, [companyId, ...ownIds]);
      totals.calls = n(calls?.n);
      totals.recordings = n(recs?.n);
      totals.uploads = n(ups?.n);
    }

    const kept: KeptCampaign[] = [];
    for (const c of shared) {
      const others: any[] = c.allDoctors
        ? []
        : await q.query(
            `SELECT d.name FROM campaign_doctors cd JOIN doctors d ON d.company_id = cd.company_id AND d.id = cd.doctor_id
              WHERE cd.company_id = ? AND cd.campaign_id = ? AND cd.doctor_id <> ? ORDER BY d.name`,
            [companyId, c.id, doctorId],
          );
      const [{ n: unlinked }] = await q.query('SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND campaign_id = ? AND doctor_id = ?', [companyId, c.id, doctorId]);
      if (c.allDoctors && n(unlinked) === 0) continue; // an every-doctor campaign with nothing of theirs: nothing to say
      kept.push({
        id: c.id, name: c.name,
        otherDoctors: others.map((o) => String(o.name)),
        reason: c.allDoctors ? 'الحملة لكل الأطباء، فلن تُحذف' : 'الحملة فيها أكثر من طبيب مختلف، فلن تُحذف وسيُشال هذا الطبيب منها فقط',
        leadsArchived: n(unlinked),
      });
    }

    const ownFilter = ownIds.length ? ` AND campaign_id NOT IN (${marks(ownIds)})` : '';
    const [{ n: elsewhere }] = await q.query(`SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND doctor_id = ?${ownFilter}`, [companyId, doctorId, ...ownIds]);
    const [{ n: links }] = await q.query(
      `SELECT COUNT(*) AS n FROM user_doctors WHERE company_id = ? AND (doctor_id = ?${ownIds.length ? ` OR campaign_id IN (${marks(ownIds)})` : ''})`,
      [companyId, doctorId, ...ownIds],
    );
    const [{ n: cases }] = await q.query('SELECT COUNT(*) AS n FROM fin_cases WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    const [{ n: collections }] = await q.query('SELECT COUNT(*) AS n FROM fin_clinic_collections WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
    const [{ n: terms }] = await q.query('SELECT COUNT(*) AS n FROM fin_clinic_terms WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);

    return {
      doctor, deleted, kept, totals,
      leadsArchivedElsewhere: n(elsewhere),
      setterLinks: n(links),
      finance: { cases: n(cases), collections: n(collections), hasTerms: n(terms) > 0 },
    };
  }

  async remove(user: TenantPrincipal, doctorId: number, confirmName: string | undefined) {
    const companyId = this.companyOf(user);
    const result = await this.ds.transaction(async (em) => {
      const doctor = await this.doctorOf(em, companyId, doctorId, true);
      if ((confirmName ?? '').trim() !== doctor.name.trim()) {
        throw new BadRequestException({ message: 'اكتب اسم الطبيب كما هو بالضبط لتأكيد الحذف', code: 'CONFIRM_NAME' });
      }
      const plan = await this.plan(em, companyId, doctorId);
      const ownIds = plan.deleted.map((c) => c.id);

      const archived = ownIds.length ? await this.deleteCampaigns(em, companyId, ownIds, user.id) : 0;
      // this doctor's leads in the campaigns that stay: archived too, the other doctors' leads are not touched
      const mine: number[] = (await em.query('SELECT id FROM leads WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId])).map((r: any) => Number(r.id));
      for (let i = 0; i < mine.length; i += 1000) await archiveLeads(em, companyId, mine.slice(i, i + 1000), user.id);

      // ---- the doctor on what stays ----
      await em.query('UPDATE leads SET doctor_id = NULL WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('UPDATE doctor_sheets SET doctor_id = NULL WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM campaign_messages WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM campaign_doctor_portals WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM campaign_doctors WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM user_doctors WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM doctor_messages WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM clinic_portals WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);

      // ---- accounts: employees' cases stay with the clinic's name; the clinic's contract and collections go ----
      await em.query(
        'UPDATE fin_cases SET clinic_name = COALESCE(NULLIF(clinic_name, \'\'), ?), doctor_id = NULL WHERE company_id = ? AND doctor_id = ?',
        [doctor.name.slice(0, 120), companyId, doctorId],
      );
      await em.query('DELETE FROM fin_clinic_collections WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);
      await em.query('DELETE FROM fin_clinic_terms WHERE company_id = ? AND doctor_id = ?', [companyId, doctorId]);

      await em.query('DELETE FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
      this.log.log(`company ${companyId}: doctor ${doctorId} «${doctor.name}» deleted by ${user.id}; campaigns deleted [${ownIds.join(',')}], kept [${plan.kept.map((c) => c.id).join(',')}], leads archived ${archived + mine.length}`);
      return { ok: true, doctor: plan.doctor, deleted: plan.deleted, kept: plan.kept, archivedLeads: archived + mine.length };
    });
    return result;
  }

  // ---- one campaign, whatever hangs on it ----

  /** What deleting this one campaign for good would do: its leads (archived), bookings, sheets, doctors and Call Center links. */
  async campaignPreview(user: TenantPrincipal, campaignId: number) {
    const companyId = this.companyOf(user);
    return this.campaignPlan(this.ds, companyId, campaignId);
  }

  private async campaignPlan(q: Q, companyId: string, campaignId: number, lock = false) {
    const [c] = await q.query(`SELECT id, name FROM campaigns WHERE company_id = ? AND id = ?${lock ? ' FOR UPDATE' : ''}`, [companyId, campaignId]);
    if (!c) throw new NotFoundException('الحملة غير موجودة');
    if (GENERAL_NAMES.includes(String(c.name))) throw new BadRequestException('لا يمكن حذف حملة الليدز العامة');
    const args = [companyId, campaignId];
    const [{ n: leads }] = await q.query('SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND campaign_id = ?', args);
    const [{ n: bookings }] = await q.query('SELECT COUNT(*) AS n FROM bookings b JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id WHERE l.company_id = ? AND l.campaign_id = ?', args);
    const [{ n: sheets }] = await q.query('SELECT COUNT(*) AS n FROM doctor_sheets WHERE company_id = ? AND campaign_id = ?', args);
    const [{ n: links }] = await q.query('SELECT COUNT(*) AS n FROM user_doctors WHERE company_id = ? AND campaign_id = ?', args);
    const doctors: string[] = (await q.query(
      `SELECT DISTINCT d.name FROM doctors d WHERE d.company_id = ? AND (d.id = (SELECT doctor_id FROM campaigns WHERE company_id = ? AND id = ?)
         OR d.id IN (SELECT doctor_id FROM campaign_doctors WHERE company_id = ? AND campaign_id = ?)) ORDER BY d.name`,
      [companyId, companyId, campaignId, companyId, campaignId])).map((r: any) => String(r.name));
    return { campaign: { id: Number(c.id), name: String(c.name) }, leads: n(leads), bookings: n(bookings), sheets: n(sheets), setterLinks: n(links), doctors };
  }

  /**
   * Deletes one campaign for good even with leads, sheets or doctors on it; the body repeats its name as confirmation.
   * As with a doctor: the leads are archived into «ليدز عامة» with their calls, bookings and recordings (restorable),
   * the sheets stop and go, the doctors stay (only their link to this campaign goes).
   */
  async removeCampaign(user: TenantPrincipal, campaignId: number, confirmName: string | undefined) {
    const companyId = this.companyOf(user);
    return this.ds.transaction(async (em) => {
      const plan = await this.campaignPlan(em, companyId, campaignId, true);
      if ((confirmName ?? '').trim() !== plan.campaign.name.trim()) {
        throw new BadRequestException({ message: 'اكتب اسم الحملة كما هو بالضبط لتأكيد الحذف', code: 'CONFIRM_NAME' });
      }
      const archived = await this.deleteCampaigns(em, companyId, [campaignId], user.id);
      this.log.log(`company ${companyId}: campaign ${campaignId} «${plan.campaign.name}» force-deleted by ${user.id}; leads archived ${archived}, sheets ${plan.sheets}`);
      return { ok: true, campaign: plan.campaign, archivedLeads: archived, sheets: plan.sheets };
    });
  }

  /**
   * The company's «ليدز عامة» campaign (made if missing), where the archived leads of the deleted campaigns go so their
   * calls, bookings and recordings stay and they can be restored.
   */
  private async generalCampaign(em: EntityManager, companyId: string): Promise<number> {
    await em.query('SELECT id FROM companies WHERE id = ? FOR UPDATE', [companyId]);
    const [found] = await em.query('SELECT id, name FROM campaigns WHERE company_id = ? AND name IN (?, ?) AND doctor_id IS NULL ORDER BY id LIMIT 1', [companyId, ...GENERAL_NAMES]);
    if (found) {
      if (found.name !== GENERAL_NAME) await em.query('UPDATE campaigns SET name = ? WHERE company_id = ? AND id = ?', [GENERAL_NAME, companyId, found.id]);
      return Number(found.id);
    }
    const r: any = await em.query('INSERT INTO campaigns (company_id, doctor_id, name, service_id, all_doctors) VALUES (?, NULL, ?, NULL, 1)', [companyId, GENERAL_NAME]);
    return Number(r.insertId);
  }

  /**
   * Deletes the campaigns. Their leads are not deleted: they are archived (restorable, numbers released) and moved to
   * «ليدز عامة» with their whole history; the campaigns' uploads go with them, their sheets stop and are deleted.
   */
  private async deleteCampaigns(em: EntityManager, companyId: string, ids: number[], byUserId: string): Promise<number> {
    const m = marks(ids);
    const args = [companyId, ...ids];
    const leadIds: number[] = (await em.query(`SELECT id FROM leads WHERE company_id = ? AND campaign_id IN (${m})`, args)).map((r: any) => Number(r.id));
    if (leadIds.length) {
      const general = await this.generalCampaign(em, companyId);
      for (let i = 0; i < leadIds.length; i += 1000) await archiveLeads(em, companyId, leadIds.slice(i, i + 1000), byUserId);
      await em.query(`UPDATE leads SET campaign_id = ?, doctor_id = NULL WHERE company_id = ? AND campaign_id IN (${m})`, [general, ...args]);
      await em.query(`UPDATE uploads SET campaign_id = ? WHERE company_id = ? AND campaign_id IN (${m})`, [general, ...args]);
    }
    await em.query(`UPDATE leads SET source_sheet_id = NULL WHERE company_id = ? AND source_sheet_id IN (SELECT id FROM (SELECT id FROM doctor_sheets WHERE company_id = ? AND campaign_id IN (${m})) s)`, [companyId, companyId, ...ids]);
    await em.query(`DELETE FROM doctor_sheets WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM uploads WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM user_doctors WHERE company_id = ? AND campaign_id IN (${m})`, args);
    // messages, results pages and the campaign's doctors go with ON DELETE CASCADE; deleted here too in case an old table lacks it
    await em.query(`DELETE FROM campaign_messages WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM campaign_doctor_portals WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM campaign_portals WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM campaign_doctors WHERE company_id = ? AND campaign_id IN (${m})`, args);
    await em.query(`DELETE FROM campaigns WHERE company_id = ? AND id IN (${m})`, args);
    return leadIds.length;
  }
}

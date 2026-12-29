import type { EntityManager } from 'typeorm';
import type { Doctor } from './doctor.entity';

/**
 * A lead's doctor: the one chosen at its booking (several-doctor campaigns) or by «تغيير الطبيب», else its campaign's own doctor. Loaded
 * relations only: join `l.doctor` and `l.campaign` → `c.doctor` first. In SQL the same rule is COALESCE(l.doctor_id, c.doctor_id).
 */
export const leadDoctor = (l: { doctor?: Doctor | null; campaign?: { doctor?: Doctor | null } | null } | null | undefined): Doctor | null =>
  l?.doctor ?? l?.campaign?.doctor ?? null;

/**
 * After SELECT, for counts of a period's leads `l` by campaign, doctor, status, source or service: reads them off
 * IDX_leads_period alone. Asked for by name because MySQL, with nearly every lead in one company, misjudges it and reads
 * all of them. A hint, not an order: without the index the query still runs.
 */
export const LEADS_PERIOD_HINT = '/*+ INDEX(l IDX_leads_period) */';

/** A doctor's changes on a lead («تغيير الطبيب»), whether it stayed the same lead or became the next version, oldest first. */
export async function doctorChanges(em: Pick<EntityManager, 'query'>, companyId: string, leadId: number): Promise<{ at: Date; from: string | null; to: string; userId: string }[]> {
  return em.query(
    'SELECT created_at AS at, from_name AS `from`, to_name AS `to`, user_id AS userId FROM lead_doctor_changes WHERE company_id = ? AND (lead_id = ? OR new_lead_id = ?) ORDER BY id LIMIT 100',
    [companyId, leadId, leadId],
  );
}

/** Whether a doctor is one of the campaign's: its own, on its list, or any for an all-doctors campaign. A lead moved to another doctor keeps its campaign, whose hours and messages are not that doctor's. */
export async function isCampaignDoctor(em: Pick<EntityManager, 'query'>, companyId: string, campaignId: number, doctorId: number): Promise<boolean> {
  const [c] = await em.query(
    `SELECT c.doctor_id AS own, c.all_doctors AS everyone, EXISTS (SELECT 1 FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id AND cd.doctor_id = ?) AS listed
       FROM campaigns c WHERE c.company_id = ? AND c.id = ?`,
    [doctorId, companyId, campaignId],
  );
  if (!c) return false;
  return c.own != null ? Number(c.own) === doctorId : !!Number(c.everyone) || !!Number(c.listed);
}

export const LEAD_DOCTOR_SQL = 'COALESCE(l.doctor_id, c.doctor_id)';

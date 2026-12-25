import type { Doctor } from './doctor.entity';

/**
 * A lead's doctor: the one chosen at its booking (several-doctor campaigns), else its campaign's own doctor. Loaded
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

export const LEAD_DOCTOR_SQL = 'COALESCE(l.doctor_id, c.doctor_id)';

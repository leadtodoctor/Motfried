import type { Doctor } from './doctor.entity';

/**
 * A lead's doctor: the one chosen at its booking (several-doctor campaigns), else its campaign's own doctor. Loaded
 * relations only: join `l.doctor` and `l.campaign` → `c.doctor` first. In SQL the same rule is COALESCE(l.doctor_id, c.doctor_id).
 */
export const leadDoctor = (l: { doctor?: Doctor | null; campaign?: { doctor?: Doctor | null } | null } | null | undefined): Doctor | null =>
  l?.doctor ?? l?.campaign?.doctor ?? null;

export const LEAD_DOCTOR_SQL = 'COALESCE(l.doctor_id, c.doctor_id)';

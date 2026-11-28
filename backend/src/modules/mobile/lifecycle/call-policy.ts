import { DataSource, EntityManager } from 'typeorm';

/**
 * How a company chases its leads. One JSON setting per company (spec_company_settings.call_policy); a company that never
 * touched it gets the original's rules: two calls a day, two days, then the WhatsApp message and the lead is closed.
 *
 * The call-window hours stay in their own two settings (claim_open_hour / claim_close_hour) because the claim engine and
 * the performance badges already read them; the settings API exposes all of it as one object.
 */
export interface CallPolicy {
  /** Calls a rep may make to one lead on one day. */
  callsPerDay: number;
  /** Days (days somebody actually rang, not calendar days) a lead is chased before its last step. */
  windowDays: number;
  /**
   * What happens after the last call and the WhatsApp message:
   *  - `unreachable`: the rep closes it as "تعذّر الوصول" and it is never drawn again.
   *  - `release`: the lead is not closed; after `releaseAfterDays` quiet days the end-of-day sweep puts it back in the
   *    pool with a fresh chase, so it can be drawn (and called) again.
   */
  finalAction: 'unreachable' | 'release';
  /** For `release`: days after the last attempt before the lead is drawable again. */
  releaseAfterDays: number;
}

export const CALL_POLICY_KEY = 'call_policy';

export const DEFAULT_CALL_POLICY: CallPolicy = { callsPerDay: 2, windowDays: 2, finalAction: 'unreachable', releaseAfterDays: 3 };

export const CALL_POLICY_LIMITS = {
  callsPerDay: { min: 1, max: 10 },
  windowDays: { min: 1, max: 14 },
  releaseAfterDays: { min: 1, max: 90 },
} as const;

const intIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** Reads the stored value; anything missing or unusable falls back field by field, so a half-valid setting never breaks the chase. */
export function parseCallPolicy(value: string | null | undefined): CallPolicy {
  let raw: any = null;
  try {
    raw = value ? JSON.parse(value) : null;
  } catch {
    raw = null;
  }
  const L = CALL_POLICY_LIMITS;
  const d = DEFAULT_CALL_POLICY;
  return {
    callsPerDay: intIn(raw?.callsPerDay, L.callsPerDay.min, L.callsPerDay.max) ?? d.callsPerDay,
    windowDays: intIn(raw?.windowDays, L.windowDays.min, L.windowDays.max) ?? d.windowDays,
    finalAction: raw?.finalAction === 'release' ? 'release' : 'unreachable',
    releaseAfterDays: intIn(raw?.releaseAfterDays, L.releaseAfterDays.min, L.releaseAfterDays.max) ?? d.releaseAfterDays,
  };
}

/** Why an incoming policy is refused, in the words the settings page shows, or null when it is fine. */
export function callPolicyError(input: Partial<Record<keyof CallPolicy, unknown>>): string | null {
  const L = CALL_POLICY_LIMITS;
  if (intIn(input.callsPerDay, L.callsPerDay.min, L.callsPerDay.max) === null) return `عدد المكالمات في اليوم رقم من ${L.callsPerDay.min} إلى ${L.callsPerDay.max}`;
  if (intIn(input.windowDays, L.windowDays.min, L.windowDays.max) === null) return `عدد أيام المتابعة رقم من ${L.windowDays.min} إلى ${L.windowDays.max}`;
  if (input.finalAction !== 'unreachable' && input.finalAction !== 'release') return 'اختر الحالة النهائية للّيد';
  if (input.finalAction === 'release' && intIn(input.releaseAfterDays, L.releaseAfterDays.min, L.releaseAfterDays.max) === null) {
    return `عدد الأيام قبل عودة الليد رقم من ${L.releaseAfterDays.min} إلى ${L.releaseAfterDays.max}`;
  }
  return null;
}

/** Total calls a lead gets before the WhatsApp step: calls per day over the window. */
export const maxAttempts = (p: CallPolicy) => p.callsPerDay * p.windowDays;

/**
 * How long a company keeps synced calls that matched no lead (the reps' calls to anyone else). 0 keeps them; N deletes
 * them N days after the call, and the phone may not upload them again. Calls with a lead are CRM evidence: never deleted.
 */
export const CALL_RETENTION_KEY = 'call_log_retention_days';
export const CALL_RETENTION_LIMITS = { min: 0, max: 365 } as const;

export async function loadCallRetentionDays(db: DataSource | EntityManager, companyId: string): Promise<number> {
  const rows: { value: string | null }[] = await db.query('SELECT value FROM spec_company_settings WHERE company_id = ? AND `key` = ? LIMIT 1', [companyId, CALL_RETENTION_KEY]);
  return intIn(rows[0]?.value, CALL_RETENTION_LIMITS.min, CALL_RETENTION_LIMITS.max) ?? 0;
}

/** The company's policy. Reads one row, so callers load it once per request rather than once per lead. */
export async function loadCallPolicy(db: DataSource | EntityManager, companyId: string): Promise<CallPolicy> {
  const rows: { value: string | null }[] = await db.query('SELECT value FROM spec_company_settings WHERE company_id = ? AND `key` = ? LIMIT 1', [companyId, CALL_POLICY_KEY]);
  return parseCallPolicy(rows[0]?.value);
}

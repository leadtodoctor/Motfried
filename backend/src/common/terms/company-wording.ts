import { DataSource, EntityManager } from 'typeorm';
import { effectiveProfile, statusLabelsOf, type Terms } from '../../modules/companies/industry/industries';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
export const withAl = (w: string) => (w.startsWith('ال') || /\s/.test(w) ? w : `ال${w}`);

/** A company's effective words (its industry template plus its own overrides). */
export async function companyTerms(ds: DataSource, companyId: string): Promise<Terms> {
  const [c] = await ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
  return withStatusNames(ds, companyId, effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).terms);
}

/**
 * «تسجيل المكالمات» in the company settings: on (the default), the app finds and uploads each lead call's recording and a
 * missing one raises an alert for the CRM Admin; off, the company records no calls, so the app looks for nothing and no
 * alert is made or shown.
 */
export async function callRecordingOn(db: DataSource | EntityManager, companyId: string | null | undefined): Promise<boolean> {
  if (!companyId) return true;
  const [c] = await db.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
  return effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).features.call_recording;
}

/** The words a company chose for every lead status and every reminder-call outcome, keyed by the stored value. */
export function outcomeLabelsOf(t: Terms): Record<string, string> {
  return {
    ...statusLabelsOf(t),
    reminder_confirmed: t.reminder_confirmed,
    reminder_no_answer: t.reminder_no_answer,
    reminder_cancelled: t.reminder_cancelled,
    reminder_rescheduled: t.reminder_rescheduled,
  };
}

/**
 * The words a company's own messages use (its industry template plus its overrides), for text the server writes itself:
 * error messages, flag labels and export headers. `visit` is the noun for what happens at a booking, with its article
 * ("الكشف" for a clinic, "المعاينة" for kitchens, and whatever the company chose).
 */
export async function companyWording(ds: DataSource, companyId: string) {
  const [c] = await ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
  const p = effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features));
  p.terms = await withStatusNames(ds, companyId, p.terms);
  return { unit: p.terms.unit, plan: p.terms.plan, bookings: p.terms.bookings, visit: withAl(p.terms.visit), industry: p.industry, terms: p.terms };
}
export type CompanyWording = Awaited<ReturnType<typeof companyWording>>;

/**
 * One place for status names: «حالات العملاء». The first active status of each kind there names that kind everywhere a
 * status is shown by its kind (the badge beside a lead, filters, reports, exports), so renaming «مهتم» on that page is
 * enough. Statuses the page has no kind for (new, booked, examined, no-show) keep the company's own words.
 */
export async function withStatusNames<T extends Terms>(db: DataSource | EntityManager, companyId: string | null | undefined, terms: T): Promise<T> {
  if (!companyId) return terms;
  const rows: { kind: string; label: string }[] = await db.query(
    'SELECT kind, label FROM lead_statuses WHERE company_id = ? AND active = 1 ORDER BY sort_order ASC, id ASC',
    [companyId],
  );
  if (!rows.length) return terms;
  const out: Record<string, string> = { ...(terms as Record<string, string>) };
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.kind)) continue;
    seen.add(r.kind);
    const key = `status_${r.kind}`;
    if (key in out || r.kind === 'won') out[key] = r.label;
  }
  return out as T;
}

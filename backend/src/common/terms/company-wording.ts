import { DataSource } from 'typeorm';
import { effectiveProfile, statusLabelsOf, type Terms } from '../../modules/companies/industry/industries';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const withAl = (w: string) => (w.startsWith('ال') || /\s/.test(w) ? w : `ال${w}`);

/** A company's effective words (its industry template plus its own overrides). */
export async function companyTerms(ds: DataSource, companyId: string): Promise<Terms> {
  const [c] = await ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
  return effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features)).terms;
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
  return { unit: p.terms.unit, plan: p.terms.plan, bookings: p.terms.bookings, visit: withAl(p.terms.visit), industry: p.industry, terms: p.terms };
}
export type CompanyWording = Awaited<ReturnType<typeof companyWording>>;

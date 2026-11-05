import { DataSource } from 'typeorm';
import { effectiveProfile } from '../../modules/companies/industry/industries';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };

/**
 * The words a company's own messages use (its industry template plus its overrides), for text the server writes itself:
 * error messages, flag labels and export headers. `visit` is the noun for what happens at a booking: the original's "الكشف",
 * "الحضور" for every other industry.
 */
export async function companyWording(ds: DataSource, companyId: string) {
  const [c] = await ds.query('SELECT industry, terms, features FROM companies WHERE id = ?', [companyId]);
  const p = effectiveProfile(c?.industry, parseJson(c?.terms), parseJson(c?.features));
  return { unit: p.terms.unit, plan: p.terms.plan, bookings: p.terms.bookings, visit: p.industry === 'clinic' ? 'الكشف' : 'الحضور', industry: p.industry };
}
export type CompanyWording = Awaited<ReturnType<typeof companyWording>>;

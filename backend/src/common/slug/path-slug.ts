/**
 * The readable parts of a campaign's registration link, motafaredcrm.com/<company>/<campaign>: each name with its
 * letters (Arabic or Latin) and digits kept, everything else turned into single dashes.
 */

/** The site's own top-level addresses: a company is never given one of them (web/lib/form-path.ts holds the same list). */
export const RESERVED_TOP = new Set([
  'accounts', 'attendance', 'billing', 'bookings', 'call-analytics', 'calls', 'campaigns', 'clinic-pages', 'clinic-revenue',
  'distribution', 'doctor-report', 'doctors', 'finance', 'leads', 'media', 'overdue', 'plan-start', 'recordings', 'reminders',
  'reps', 'services', 'settings', 'team-watch', 'templates', 'upload', 'workload', 'worksheet', 'platform', 'campaign', 'clinic',
  'dr', 'f', 'forgot-password', 'login', 'privacy', 'register', 'reset-password', 'verify-email', 'welcome', 'a',
  'change-password', 'api', '_next', 'brand', 'fonts',
]);

export const PATH_SLUG_MAX = 60;

/** A name as a link part: «حملة تقويم - ديسمبر» → «حملة-تقويم-ديسمبر», «Lead to Doctor» → «lead-to-doctor». */
export function pathSlug(name: string): string {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '') // diacritics and tatweel
    .replace(/[^a-z0-9ء-ي٠-٩۰-۹]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PATH_SLUG_MAX)
    .replace(/-+$/g, '');
}

/** The first free form of a slug: itself, then -2, -3… (`taken` answers whether a candidate is in use). */
export async function freeSlug(base: string, taken: (candidate: string) => Promise<boolean>, reserved: Set<string> = new Set()): Promise<string> {
  const root = base || 'link';
  for (let i = 1; i < 1000; i++) {
    const suffix = i === 1 ? '' : `-${i}`;
    const candidate = `${root.slice(0, PATH_SLUG_MAX - suffix.length)}${suffix}`;
    if (!reserved.has(candidate) && !(await taken(candidate))) return candidate;
  }
  return `${root.slice(0, PATH_SLUG_MAX - 9)}-${Date.now().toString(36)}`;
}

/**
 * A free readable alias for a password page, unique in its address space: the campaign pages (/campaign/…, the
 * campaign's link and each doctor's) or the clinic pages (/clinic/…). `fresh` adds a short random tail, for a link
 * re-issued so the old address stops working.
 */
export async function portalAlias(
  query: (sql: string, params: unknown[]) => Promise<any[]>,
  space: 'campaign' | 'clinic',
  name: string,
  fresh = false,
): Promise<string> {
  const tables = space === 'campaign' ? ['campaign_portals', 'campaign_doctor_portals'] : ['clinic_portals'];
  const tail = fresh ? `-${Math.random().toString(36).slice(2, 6)}` : '';
  const base = `${pathSlug(name).slice(0, PATH_SLUG_MAX - tail.length) || 'link'}${tail}`;
  return freeSlug(base, async (x) => {
    for (const t of tables) if ((await query(`SELECT 1 FROM ${t} WHERE alias = ? OR slug = ? LIMIT 1`, [x, x])).length) return true;
    return false;
  });
}

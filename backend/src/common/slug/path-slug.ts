/**
 * The readable parts of a campaign's registration link, motafaredcrm.com/<company>/<campaign>, and of the password
 * pages (/campaign/…, /clinic/…): always English, an Arabic name translated (english-slug.ts), never percent-encoded.
 */
import { englishSlug, isEnglishSlug, localEnglishSlug } from './english-slug';

export { englishSlug, isEnglishSlug };

/** The site's own top-level addresses: a company is never given one of them (web/lib/form-path.ts holds the same list). */
export const RESERVED_TOP = new Set([
  'accounts', 'assistant-credits', 'attendance', 'billing', 'bookings', 'call-analytics', 'calls', 'campaigns', 'clinic-pages', 'clinic-revenue',
  'distribution', 'doctor-report', 'doctors', 'finance', 'leads', 'media', 'overdue', 'plan-start', 'recordings', 'reminders',
  'reps', 'services', 'settings', 'team-watch', 'templates', 'upload', 'workload', 'worksheet', 'platform', 'campaign', 'clinic',
  'dr', 'f', 'forgot-password', 'login', 'privacy', 'register', 'reset-password', 'verify-email', 'welcome', 'a',
  'change-password', 'api', '_next', 'brand', 'fonts',
]);

export const PATH_SLUG_MAX = 60;

/** A name as a link part, from the dictionary alone: «حملة تقويم - ديسمبر» → «orthodontics-campaign-december». */
export function pathSlug(name: string): string {
  return localEnglishSlug(name, PATH_SLUG_MAX);
}

/** The earlier addresses that keep working, «a|b», with `old` first and `next` left out (at most 1000 characters). */
export function withPrev(prev: string | null | undefined, old: string | null | undefined, next: string): string | null {
  const list = [...new Set([old, ...String(prev ?? '').split('|')])].filter((x): x is string => !!x && x !== next);
  const kept: string[] = [];
  for (const x of list) if ([...kept, x].join('|').length <= 1000) kept.push(x);
  return kept.length ? kept.join('|') : null;
}

/** SQL: whether a «|»-separated list column holds the bound value (bind it through likeArg). */
export const inList = (col: string) => `CONCAT('|', ${col}, '|') LIKE CONCAT('%|', ?, '|%')`;
export const likeArg = (s: string) => s.replace(/[%_\\]/g, (m) => `\\${m}`);

/** An address part an admin typed: lower case, spaces as dashes, English letters, digits and dashes only, 3 to 60. */
export function typedSlug(input: unknown): { slug: string } | { error: string } {
  const raw = String(input ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  if (!raw) return { error: 'أدخل الرابط' };
  if (/[؀-ۿ]/.test(raw)) return { error: 'الرابط لازم يكون بحروف إنجليزية' };
  if (!isEnglishSlug(raw)) return { error: 'حروف إنجليزية وأرقام وشرطة (-) فقط' };
  if (raw.length < 3) return { error: 'الرابط قصير جدًا، 3 أحرف على الأقل' };
  if (raw.length > PATH_SLUG_MAX) return { error: `الرابط طويل جدًا، ${PATH_SLUG_MAX} حرفًا كحد أقصى` };
  return { slug: raw };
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
  const base = `${(await englishSlug(name, PATH_SLUG_MAX - tail.length)) || 'link'}${tail}`;
  return freeSlug(base, async (x) => {
    for (const t of tables) {
      if ((await query(`SELECT 1 FROM ${t} WHERE alias = ? OR slug = ? LIMIT 1`, [x, x])).length) return true;
      // an earlier address of another link still answers there (prev_aliases comes with migration 1798000000000)
      if ((await query(`SELECT 1 FROM ${t} WHERE ${inList('prev_aliases')} LIMIT 1`, [likeArg(x)]).catch(() => [])).length) return true;
    }
    return false;
  });
}

/**
 * Gives a password page a new English alias and saves it: the first time it is shown, when its alias is still Arabic
 * from before (the old one keeps answering, prev_aliases), or re-issued (`fresh`: the old addresses all stop).
 */
export async function renewAlias(
  query: (sql: string, params: unknown[]) => Promise<any[]>,
  table: 'campaign_portals' | 'campaign_doctor_portals' | 'clinic_portals',
  where: string,
  params: unknown[],
  name: string,
  fresh = false,
): Promise<string> {
  const alias = await portalAlias(query, table === 'clinic_portals' ? 'clinic' : 'campaign', name, fresh);
  const [cur] = await query(`SELECT alias, prev_aliases AS prev FROM ${table} WHERE ${where}`, params).catch(() => [null]);
  if (!cur) {
    // before migration 1798000000000: no list of earlier addresses yet
    await query(`UPDATE ${table} SET alias = ? WHERE ${where}`, [alias, ...params]);
    return alias;
  }
  const prev = fresh ? null : withPrev(cur.prev, cur.alias, alias);
  await query(`UPDATE ${table} SET alias = ?, prev_aliases = ? WHERE ${where}`, [alias, prev, ...params]);
  return alias;
}

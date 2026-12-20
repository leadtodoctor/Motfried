/**
 * A campaign's readable registration link is motafaredcrm.com/<company>/<campaign>: any two-part address whose first
 * part is not one of the site's own pages. The backend never gives a company one of these names (common/slug/path-slug.ts).
 */
export const TOP_LEVEL = [
  'accounts', 'assistant-credits', 'attendance', 'billing', 'bookings', 'call-analytics', 'calls', 'campaigns', 'clinic-pages', 'clinic-revenue',
  'distribution', 'doctor-report', 'doctors', 'finance', 'leads', 'media', 'overdue', 'plan-start', 'recordings', 'reminders',
  'reps', 'services', 'settings', 'team-watch', 'templates', 'upload', 'workload', 'worksheet', 'platform', 'campaign', 'clinic',
  'dr', 'f', 'forgot-password', 'login', 'privacy', 'register', 'reset-password', 'verify-email', 'welcome', 'a',
  'change-password', 'api', '_next', 'brand', 'fonts',
];

const TOP = new Set(TOP_LEVEL);

/** /<company>/<campaign>: two parts, the first not a page of the site, and no dot in either (a slug never has one, a file does). */
export function isCampaignFormPath(pathname: string): boolean {
  const parts = pathname.split('/');
  if (parts.length !== 3 || parts[0] !== '' || !parts[1] || !parts[2]) return false;
  let first: string, second: string;
  try { [first, second] = [decodeURIComponent(parts[1]), decodeURIComponent(parts[2])]; } catch { return false; }
  return !TOP.has(first.toLowerCase()) && !first.includes('.') && !second.includes('.');
}

/** The public lead forms, where the first-visit loading curtain is never shown. */
export function isLeadFormPath(pathname: string): boolean {
  return pathname.startsWith('/f/') || pathname.startsWith('/dr/') || isCampaignFormPath(pathname);
}

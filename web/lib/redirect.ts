/** Where a visitor may be sent after signing in, and which paths need a session at all. */
import { isCampaignFormPath } from './form-path';

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const SELF_PAGES = new Set(['/login', '/register', '/change-password', '/forgot-password', '/reset-password']);

/**
 * The destination remembered across the sign-in page. Only a path on this site is accepted: anything that a
 * browser could read as another host (`//x`, `/\x`, a scheme, an encoded double slash) or that contains control
 * characters falls back to the overview, so the sign-in page cannot be used as an open redirect.
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/';
  if (CONTROL_OR_BACKSLASH.test(raw)) return '/';
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return '/';
  }
  if (decoded.startsWith('//') || CONTROL_OR_BACKSLASH.test(decoded)) return '/';
  if (SELF_PAGES.has(raw.split(/[?#]/)[0])) return '/';
  return raw;
}

export function loginUrl(destination: string): string {
  const next = safeNext(destination);
  return next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}

/** Reachable without a session: sign-in and sign-up, the public lead forms (a doctor's /dr/…, a campaign's /f/…) and clinic page, the app's short download link (/a/…), static files and the brand images (the sign-in page shows the logo before anyone is signed in), the API proxy. */
export function isPublicPath(pathname: string): boolean {
  if (['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/privacy', '/favicon.ico', '/icon.png', '/apple-icon.png', '/welcome', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest'].includes(pathname)) return true;
  if (isCampaignFormPath(pathname)) return true; // a campaign's readable link, /<company>/<campaign>
  return ['/dr/', '/f/', '/clinic/', '/campaign/', '/a/', '/_next/', '/fonts/', '/brand/', '/api/'].some((prefix) => pathname.startsWith(prefix) && pathname.length > prefix.length);
}

/**
 * The cheap check in front of every page: no session cookie means go and sign in. It decides nothing about
 * rights; every page validates the session against the API, and the API enforces permissions.
 */
export function gate(req: { pathname: string; search: string; hasSession: boolean }): { redirect: string } | null {
  if (isPublicPath(req.pathname) || req.hasSession) return null;
  return { redirect: loginUrl(req.pathname + req.search) };
}

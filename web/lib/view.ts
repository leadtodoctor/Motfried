/**
 * The platform admin's view of a company's dashboard. The company is part of the address,
 * /platform/view/<company id>/<the dashboard page>, never a cookie, so the admin's own pages are never affected and
 * going back to them is an ordinary navigation. The web server renders the company's own pages for that address and
 * tells the API which company with a header; the API honours it for a platform admin alone, read-only.
 */

import { isCampaignFormPath } from './form-path';

export const VIEW_HEADER = 'x-view-company';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const VIEW_PATH = new RegExp(`^/platform/view/(${UUID})(/.*)?$`, 'i');
const OWN_PAGES = new Set(['/login', '/register', '/change-password', '/forgot-password', '/reset-password']);

/** Where a company's dashboard opens for the platform admin. */
export const viewBase = (companyId: string) => `/platform/view/${companyId.toLowerCase()}`;

/** The company and the dashboard page an address under /platform/view/ points at, or null for any other address. */
export function parseViewPath(pathname: string): { companyId: string; inner: string } | null {
  const m = VIEW_PATH.exec(pathname);
  if (!m) return null;
  const inner = m[2] && m[2] !== '/' ? m[2].replace(/\/+$/, '') || '/' : '/';
  return { companyId: m[1].toLowerCase(), inner };
}

/** The company of the view a request came from (its Referer), only when that page is on this same site. */
export function viewFromReferer(referer: string | null | undefined, origin: string): string | null {
  if (!referer) return null;
  try {
    const u = new URL(referer);
    if (u.origin !== origin) return null;
    return parseViewPath(u.pathname)?.companyId ?? null;
  } catch {
    return null;
  }
}

/** A company dashboard page (as opposed to the platform's pages, the API, sign-in pages and static files). */
export function isDashboardPage(pathname: string): boolean {
  if (pathname.startsWith('/platform') || pathname.startsWith('/api') || pathname.startsWith('/_next')) return false;
  if (OWN_PAGES.has(pathname)) return false;
  if (['/dr/', '/f/', '/clinic/', '/campaign/', '/fonts/', '/brand/'].some((p) => pathname.startsWith(p))) return false;
  if (isCampaignFormPath(pathname)) return false;
  return !/\.[a-z0-9]+$/i.test(pathname); // files such as /icon.png
}

/** A dashboard link as it must be written inside the view (unchanged outside it). */
export function inView(base: string | undefined, href: string): string {
  if (!base || !href.startsWith('/') || href.startsWith('/platform') || href.startsWith('/api')) return href;
  if (href === '/') return base;
  if (href.startsWith('/?')) return base + href.slice(1);
  return base + href;
}

/** The dashboard page an address shows, with the view's prefix removed. */
export function outOfView(base: string | undefined, pathname: string): string {
  if (!base || !pathname.startsWith(base)) return pathname;
  return pathname.slice(base.length) || '/';
}

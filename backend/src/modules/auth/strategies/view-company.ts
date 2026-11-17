import type { Request } from 'express';

/** The header the web sends with every read made for the platform admin's view of a company. */
export const VIEW_COMPANY_HEADER = 'x-view-company';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_PATH = /^\/platform\/view\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

/**
 * Which company a request asks to look at through the platform admin's company view, or null. It is only a request:
 * JwtStrategy honours it for a platform admin alone (read-only), and ignores it for everyone else.
 *
 * Read from the X-View-Company header (sent by the web server), or else from the Referer when the call was made by a
 * page at /platform/view/<company>/... on our own site (the browser's direct API calls from that page).
 */
export function viewedCompany(req: Pick<Request, 'headers'> | undefined, frontendUrl = process.env.FRONTEND_URL): string | null {
  const h = first(req?.headers?.[VIEW_COMPANY_HEADER]);
  if (typeof h === 'string' && UUID.test(h.trim())) return h.trim().toLowerCase();

  const referer = first(req?.headers?.referer);
  if (typeof referer !== 'string') return null;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return null;
  }
  const own = [first(req?.headers?.['x-forwarded-host']), first(req?.headers?.host), hostOf(frontendUrl) ?? undefined]
    .filter((x): x is string => typeof x === 'string' && x.length > 0)
    .flatMap((x) => x.split(','))
    .map((x) => x.trim().toLowerCase());
  if (!own.includes(url.host.toLowerCase())) return null;
  return VIEW_PATH.exec(url.pathname)?.[1].toLowerCase() ?? null;
}

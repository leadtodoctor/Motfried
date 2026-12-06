import type { NextFunction, Request, Response } from 'express';
import { getAllowedOrigins, isAllowedOrigin } from './origins';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** scheme://host[:port] of a Referer, or null. */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).origin; } catch { return null; }
}

/** Whether a request that changes something came from a page this API trusts. Pure, for the tests. */
export function csrfVerdict(
  req: { method: string; url: string; headers: Record<string, string | string[] | undefined> },
  allowed: (string | RegExp)[],
): 'ok' | 'refused' {
  if (SAFE.has(req.method.toUpperCase())) return 'ok';
  if (req.url.startsWith('/api/webhooks')) return 'ok'; // payment providers call these server to server, signed
  const h = (k: string) => { const v = req.headers[k]; return (Array.isArray(v) ? v[0] : v) ?? ''; };
  // a browser says outright that another site sent this request
  if (h('sec-fetch-site').toLowerCase() === 'cross-site') return 'refused';
  const origin = h('origin');
  if (origin === 'null') return 'refused'; // a sandboxed frame or a page opened from a file
  const from = origin || originOf(h('referer'));
  // no browser origin at all: the phone app, the web server's own calls, a payment provider, a script
  if (!from) return 'ok';
  return isAllowedOrigin(from, allowed) ? 'ok' : 'refused';
}

/**
 * CSRF protection for every request that changes something (POST, PUT, PATCH, DELETE). The session cookie is
 * SameSite=Lax, which already keeps it off another site's form posts; this adds a second wall that does not depend on
 * the browser: the request must come from one of the site's own pages (Origin, or Referer when there is no Origin, and
 * the browser's Sec-Fetch-Site). The phone app and server-to-server calls send no browser origin and pass as before.
 */
export function csrfProtection() {
  const allowed = getAllowedOrigins();
  return (req: Request, res: Response, next: NextFunction) => {
    if (csrfVerdict({ method: req.method, url: req.originalUrl || req.url, headers: req.headers as any }, allowed) === 'ok') return next();
    console.warn(`[CSRF] Refused ${req.method} ${String(req.originalUrl || req.url).split('?')[0]} from ${String(req.headers.origin || req.headers.referer || '-').slice(0, 200)}`);
    res.status(403).json({ statusCode: 403, message: 'رُفض الطلب لأنه لم يصدر من صفحات الموقع', code: 'CSRF_ORIGIN' });
  };
}

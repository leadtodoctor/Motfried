import { cookies, headers } from 'next/headers';
import { VIEW_HEADER } from './view';
import { interpretMe, type MeResult } from './me';

/**
 * Where the API lives, from the web server's point of view (the browser only ever talks to this web app). A bare host
 * (api.example.com, as Railway's domain variables give it) is read as https://, and a trailing /api is dropped, the same
 * way next.config.js reads it for the /api proxy; without a scheme every server-side request failed.
 */
export const API_URL = (() => {
  const raw = (process.env.API_URL || 'http://127.0.0.1:3000').trim().replace(/\/+$/, '').replace(/\/api$/, '');
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
})();

/** On a company-view page, the company the platform admin is looking at, for the API (empty everywhere else). */
export function viewHeaders(): Record<string, string> {
  const company = headers().get(VIEW_HEADER);
  return company ? { [VIEW_HEADER]: company } : {};
}

/** The signed-in user, read on the server with the visitor's own cookie. Never cached. */
export async function getMe(): Promise<MeResult> {
  const cookieHeader = cookies().toString();
  if (!cookieHeader.includes('access_token=')) return { kind: 'anonymous' };
  try {
    const res = await fetch(`${API_URL}/api/auth/me`, { headers: { cookie: cookieHeader, ...viewHeaders() }, cache: 'no-store' });
    const body = await res.json().catch(() => null);
    return interpretMe(res.status, body);
  } catch {
    return { kind: 'error' };
  }
}

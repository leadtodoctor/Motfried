/** The session as the API describes it (GET /api/auth/me), and what the dashboard does with it. */

import { readFeatures, readTerms, type Features, type Terms } from './terms';

export interface Entitlement {
  state: string;
  allowed: { read: boolean; write: boolean; billing: boolean; work: boolean };
  read_only: boolean;
}

/** How the dashboard presents the user's company: its name and logo, and its industry's words and features. */
export interface CompanyProfile {
  id: string;
  name: string;
  logo_url: string | null;
  industry: string;
  terms: Terms;
  features: Features;
  /** Page id → Material Symbol the company picked for its menu. */
  nav_icons?: Record<string, string>;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  company_id: string | null;
  role: string | null;
  permissions: string[];
  platform_role: 'platform_admin' | null;
  must_change_password: boolean;
  /** True while a platform admin is looking at this company through the company view: read-only. */
  view_as: boolean;
  entitlement: Entitlement | null;
  /** Null for a platform admin (no company). */
  company: CompanyProfile | null;
  /** False until the account's email is confirmed from the link sent at sign-up (missing = confirmed). */
  email_verified?: boolean;
}

export type MeResult =
  | { kind: 'user'; me: Me }
  | { kind: 'anonymous' }
  | { kind: 'must-change'; me?: Me }
  | { kind: 'error' };

const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function interpretMe(status: number, body: unknown): MeResult {
  if (status === 401) return { kind: 'anonymous' };
  if (status === 403 && isObject(body) && body.code === 'PASSWORD_CHANGE_REQUIRED') return { kind: 'must-change' };
  if (status !== 200 || !isObject(body) || typeof body.id !== 'string') return { kind: 'error' };
  const me: Me = {
    id: body.id,
    name: typeof body.name === 'string' ? body.name : '',
    email: typeof body.email === 'string' ? body.email : '',
    company_id: body.company_id ?? null,
    role: body.role ?? null,
    permissions: Array.isArray(body.permissions) ? body.permissions.filter((p: unknown) => typeof p === 'string') : [],
    platform_role: body.platform_role === 'platform_admin' ? 'platform_admin' : null,
    must_change_password: body.must_change_password === true,
    view_as: body.view_as === true,
    entitlement: isObject(body.entitlement) ? (body.entitlement as unknown as Entitlement) : null,
    company: readCompany(body.company),
    email_verified: body.email_verified !== false,
  };
  return me.must_change_password ? { kind: 'must-change', me } : { kind: 'user', me };
}

/** The company block of /auth/me; missing or malformed words fall back to the original clinic words. */
export function readCompany(raw: unknown): CompanyProfile | null {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    // only an https address is shown as an image; the API refuses anything else on save as well
    logo_url: typeof raw.logo_url === 'string' && raw.logo_url.startsWith('https://') ? raw.logo_url : null,
    industry: typeof raw.industry === 'string' ? raw.industry : 'clinic',
    terms: readTerms(raw.terms),
    features: readFeatures(raw.features),
    nav_icons: readNavIcons(raw.nav_icons),
  };
}

/** Only well-formed pairs (a page id and an icon name) reach the menu; anything else is dropped. */
export function readNavIcons(raw: unknown): Record<string, string> {
  if (!isObject(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(([k, v]) => /^[a-z0-9-]{2,40}$/.test(k) && typeof v === 'string' && /^[a-z0-9_]{2,40}$/.test(v)),
  ) as Record<string, string>;
}

/**
 * A company that may not work right now (no subscription, lapsed, payment pending or failed) but whose
 * subscription can still be paid, seen by someone allowed to see billing: they get the billing page alone.
 */
export function billingOnly(me: Me): boolean {
  return (
    !me.platform_role &&
    !!me.company_id &&
    !!me.entitlement &&
    !me.entitlement.allowed.read &&
    me.entitlement.allowed.billing &&
    me.permissions.includes('billing.view')
  );
}

export type Access = 'dashboard' | 'no-dashboard' | 'platform' | 'blocked';

/** What this user is shown instead of (or as) the dashboard. Display only; the API enforces every right again. */
export function accessFor(me: Me): Access {
  if (me.platform_role === 'platform_admin') return 'platform';
  if (!me.company_id || !me.entitlement || !me.entitlement.allowed.read) return 'blocked';
  return me.permissions.includes('dashboard.view') ? 'dashboard' : 'no-dashboard';
}

/** What the sign-in box holds: an email when it has an @, otherwise a phone number (the API accepts either). */
export function loginIdentifier(value: string): { email: string } | { phone: string } {
  const v = value.trim();
  return v.includes('@') ? { email: v.toLowerCase() } : { phone: v };
}

/** Plain Arabic messages for the sign-in form (the original's wording where it had one). */
export function loginErrorMessage(r: { status: number; empty?: boolean }): string {
  if (r.empty) return 'أدخل رقم الهاتف أو البريد وكلمة المرور';
  if (r.status === 401) return 'بيانات الدخول أو كلمة المرور غير صحيحة';
  if (r.status === 429) return 'محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى';
  if (r.status === 0) return 'لا يوجد اتصال بالخادم، حاول مرة أخرى';
  return 'حدثت مشكلة، حاول مرة أخرى';
}

/**
 * The platform administrator's pages (/platform/*): the platform's own data across every company, and the words
 * for it. The admin belongs to no company, so nothing here uses a company's terms.
 */
import type { Tone } from './billing';

export type CompanyStatus = 'pending' | 'active' | 'inactive' | 'suspended';

/** GET /api/companies (as platform admin: every company). */
export interface PlatformCompany {
  id: string;
  name: string;
  industry: string;
  status: CompanyStatus;
  phone_whatsapp: string | null;
  phone_telephone: string | null;
  address: string | null;
  owner_user_id: string | null;
  created_at: string;
}

/** GET /api/subscriptions (as platform admin: every subscription, with its company). */
export interface PlatformSubscription {
  id: string;
  company_id: string;
  plan_price_id: string;
  status: 'incomplete' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired' | 'unpaid';
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  created_at: string;
}

/** GET /api/billing/manual-requests (as platform admin). */
export interface PlatformPaymentRequest {
  id: string;
  company_id: string;
  plan_price_id: string;
  reference: string;
  payer_phone: string | null;
  note: string | null;
  receipt_reference: string | null;
  expected_amount: string | number;
  currency: string;
  status: 'pending_verification' | 'approved' | 'rejected';
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

/** GET /api/dashboard/stats (as platform admin). */
export interface PlatformStats {
  totalCompanies: number;
  totalUsers: number;
  totalSubscriptions: number;
  activeSubscriptions: number;
  totalRevenue: number;
}

export interface PlatformMember {
  id: string;
  company_id: string;
  role: string;
  status: 'active' | 'inactive' | 'suspended';
  user: { id: string; name: string; email: string; phone: string | null; whatsapp_phone?: string | null; status: string } | null;
}

export const COMPANY_STATUS: Record<CompanyStatus, { label: string; tone: Tone }> = {
  active: { label: 'فعّالة', tone: 'good' },
  pending: { label: 'جديدة', tone: 'brand' },
  inactive: { label: 'متوقفة', tone: 'muted' },
  suspended: { label: 'متوقفة', tone: 'critical' },
};

export const SUBSCRIPTION_STATUS: Record<PlatformSubscription['status'], { label: string; tone: Tone }> = {
  trialing: { label: 'تجريبي', tone: 'brand' },
  active: { label: 'فعّال', tone: 'good' },
  past_due: { label: 'متأخر', tone: 'warning' },
  unpaid: { label: 'غير مدفوع', tone: 'critical' },
  incomplete: { label: 'مستني الدفع', tone: 'warning' },
  canceled: { label: 'ملغي', tone: 'muted' },
  expired: { label: 'منتهي', tone: 'critical' },
};

export const ROLE_NAMES: Record<string, string> = { owner: 'CRM Admin', admin: 'مسؤول (ملغى)', team_lead: 'رئيس فريق (ملغى)', sales: 'Call Center', media_buyer: 'Media Buyer' };

/** Each company's most recent subscription (the one that decides what it may do). */
export function latestSubscriptionByCompany(subs: PlatformSubscription[]): Map<string, PlatformSubscription> {
  const out = new Map<string, PlatformSubscription>();
  for (const s of subs) {
    const prev = out.get(s.company_id);
    if (!prev || new Date(s.created_at).getTime() > new Date(prev.created_at).getTime()) out.set(s.company_id, s);
  }
  return out;
}

/** How many of `rows` belong to each company. */
export function countByCompany(rows: { company_id: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.company_id, (out.get(r.company_id) ?? 0) + 1);
  return out;
}

/** A plan's URL-safe slug from its name (the API requires one); Arabic names get a short unique one. */
export function slugFor(name: string, taken: string[], now = Date.now()): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  let slug = base.length >= 2 ? base.slice(0, 50) : `plan-${now.toString(36)}`;
  if (taken.includes(slug)) slug = `${slug}-${now.toString(36).slice(-5)}`;
  return slug;
}

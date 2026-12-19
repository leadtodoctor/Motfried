/**
 * The billing page's data (subscription status, plans, manual payment requests, payments) and the wording around
 * it: state names, money, dates and plan limits in plain Arabic.
 */

export type EntitlementState = 'trial' | 'active' | 'past_due' | 'payment_pending' | 'payment_failed' | 'expired' | 'cancelled' | 'suspended' | 'none';

/** GET /api/subscriptions/status */
export interface SubscriptionStatus {
  state: EntitlementState;
  allowed: { read: boolean; write: boolean; billing: boolean; work: boolean };
  read_only: boolean;
  grace_until?: string;
  subscription_id?: string;
  current_period_end?: string;
  trial_ends_at?: string;
  cancel_at_period_end?: boolean;
  plan?: { plan_price_id: string; name?: string; interval: 'month' | 'year'; amount: number; currency: string };
}

export interface PlanPrice {
  id: string;
  amount: string | number;
  currency: string;
  interval: 'month' | 'year';
  is_active: boolean;
}

/** GET /api/plans */
export interface Plan {
  id: string;
  name: string;
  description: string | null;
  features: Record<string, unknown> | null;
  is_active: boolean;
  /** «الباقة التجريبية»: every new company starts on it; never offered for purchase or renewal. */
  is_trial?: boolean;
  /** A plan made for one company: only that company sees it on its billing page. Null = offered to every company. */
  company_id?: string | null;
  plan_prices: PlanPrice[];
}

/** GET /api/billing/manual-requests */
export interface ManualPaymentRequest {
  id: string;
  plan_price_id: string;
  reference: string;
  expected_amount: string | number;
  currency: string;
  status: 'pending_verification' | 'approved' | 'rejected';
  review_note: string | null;
  created_at: string;
}

/** GET /api/payments */
export interface Payment {
  id: string;
  provider: string;
  /** The transfer or receipt number, when there is one. */
  provider_payment_id?: string | null;
  amount: string | number;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded' | 'partially_refunded';
  paid_at: string | null;
  created_at: string;
}

/** GET /api/billing/payment-methods. A provider is null while its credentials are not configured. */
export interface PaymentMethods {
  /** `url` is the payment link (a real http(s) link) the transfer button opens; `address` is the handle to copy. */
  instapay: { address: string | null; url?: string | null; account_name: string | null } | null;
  stripe: { enabled: boolean } | null;
  paymob: { enabled: boolean } | null;
  support_whatsapp: string | null;
}

/** How a payment's provider is named in the history table. */
export const PROVIDER_LABEL: Record<string, string> = {
  instapay: 'InstaPay',
  stripe: 'بطاقة (Stripe)',
  paymob: 'بطاقة (Paymob)',
};

export type Tone = 'good' | 'warning' | 'critical' | 'muted' | 'brand';

export const STATE_INFO: Record<EntitlementState, { label: string; tone: Tone; text: string }> = {
  trial: { label: 'فترة تجريبية', tone: 'brand', text: 'جميع المزايا متاحة خلال الفترة التجريبية.' },
  active: { label: 'فعّال', tone: 'good', text: 'الاشتراك فعّال ويستطيع الفريق العمل بصورة طبيعية.' },
  past_due: { label: 'متأخر في الدفع', tone: 'warning', text: 'فات موعد التجديد. يستمر عمل الفريق حتى نهاية فترة السماح، فادفع قبل انتهائها.' },
  payment_pending: { label: 'في انتظار تأكيد الدفع', tone: 'warning', text: 'وصلنا طلب الدفع ونحن نراجعه. سيُفعَّل الاشتراك فور التأكد منه.' },
  payment_failed: { label: 'الدفع فشل', tone: 'critical', text: 'آخر دفعة لم تتم. ادفع مجددًا ليعود الفريق إلى العمل.' },
  expired: { label: 'منتهي', tone: 'critical', text: 'انتهى الاشتراك. يتوقف الفريق حتى التجديد، وبياناتكم محفوظة.' },
  cancelled: { label: 'ملغي', tone: 'critical', text: 'الاشتراك أُلغي. اشترك مجددًا ليعود الفريق إلى العمل، وبياناتكم محفوظة.' },
  suspended: { label: 'متوقف', tone: 'critical', text: 'أوقفت إدارة المنصة حساب الشركة. تواصل مع الدعم.' },
  none: { label: 'لا يوجد اشتراك', tone: 'muted', text: 'ليس لدى الشركة اشتراك بعد. اختر باقة من الأسفل وادفع للبدء.' },
};

/** States in which paying is the next step, so the page leads with the plans. */
export const NEEDS_PAYMENT: EntitlementState[] = ['none', 'expired', 'cancelled', 'payment_failed', 'past_due'];

export const REQUEST_STATUS: Record<ManualPaymentRequest['status'], { label: string; tone: Tone }> = {
  pending_verification: { label: 'قيد المراجعة', tone: 'warning' },
  approved: { label: 'مقبول', tone: 'good' },
  rejected: { label: 'مرفوض', tone: 'critical' },
};

export const PAYMENT_STATUS: Record<Payment['status'], { label: string; tone: Tone }> = {
  pending: { label: 'معلّق', tone: 'warning' },
  succeeded: { label: 'تم', tone: 'good' },
  failed: { label: 'فشل', tone: 'critical' },
  refunded: { label: 'مُسترد', tone: 'muted' },
  partially_refunded: { label: 'مُسترد جزئيًا', tone: 'muted' },
};

export const INTERVAL: Record<'month' | 'year', { per: string; every: string }> = {
  month: { per: 'شهر', every: 'شهريًا' },
  year: { per: 'سنة', every: 'سنويًا' },
};

const CURRENCY: Record<string, string> = { EGP: 'ج.م', USD: '$', SAR: 'ر.س', AED: 'د.إ' };

/** 299 EGP → "299 ج.م"; 25000.5 → "25,000.5". Latin digits, as in the rest of the dashboard. */
export function formatMoney(amount: string | number, currency: string): string {
  const n = Number(amount);
  const num = Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(amount);
  return `${num} ${CURRENCY[currency?.toUpperCase()] ?? currency}`;
}

/** An ISO date as a Cairo calendar day, "١ ديسمبر ٢٠٢٦" with Latin digits: "1 ديسمبر 2026". Invalid → "—". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(d);
}

const LIMITS: Record<string, (n: string) => string> = {
  max_users: (n) => `حتى ${n} مستخدم`,
  max_doctors: (n) => `حتى ${n} طبيب`,
  max_campaigns: (n) => `حتى ${n} حملة`,
  max_sheet_links: (n) => `حتى ${n} ربط Google Sheet`,
};

/**
 * Limits older plans may still carry that the server never applied (lead sources, calls and new clients a month). They
 * were taken off the plan form (Dec 2026) and are never shown, so no company is promised a cap that does not exist.
 */
const RETIRED_LIMITS = new Set(['max_lead_sources', 'max_calls_per_month', 'max_contacts_per_month']);

/** A plan's limits as short lines a customer understands; unknown keys are shown as they are. */
export function featureLines(features: Record<string, unknown> | null | undefined): string[] {
  if (!features) return [];
  return Object.entries(features)
    .filter(([k, v]) => !k.startsWith('_') && !RETIRED_LIMITS.has(k) && v !== null && v !== undefined && v !== false)
    .map(([k, v]) => {
      const n = typeof v === 'number' ? v.toLocaleString('en-US') : String(v);
      if (v === -1 || v === 'unlimited') return `${LIMITS[k]?.('∞') ?? k} (دون حد)`;
      return LIMITS[k]?.(n) ?? (v === true ? k : `${k}: ${n}`);
    });
}

/** The one line under the plan name: when it renews, ends or ended. */
export function periodLine(s: SubscriptionStatus): string | null {
  if (s.state === 'trial' && s.trial_ends_at) return `تنتهي الفترة التجريبية ${formatDate(s.trial_ends_at)}`;
  if (s.state === 'past_due' && s.grace_until) return `آخر يوم في فترة السماح ${formatDate(s.grace_until)}`;
  if (!s.current_period_end) return null;
  if (s.state === 'active' || s.state === 'trial') {
    return s.cancel_at_period_end ? `التجديد ملغي: الاشتراك سيتوقف ${formatDate(s.current_period_end)}` : `يتجدد ${formatDate(s.current_period_end)}`;
  }
  if (s.state === 'expired' || s.state === 'cancelled') return `انتهى ${formatDate(s.current_period_end)}`;
  return null;
}

/** The plan prices a company can pay for, cheapest first within each plan. */
export function payablePrices(plan: Plan): PlanPrice[] {
  return (plan.plan_prices ?? []).filter((p) => p.is_active).sort((a, b) => (a.interval === b.interval ? Number(a.amount) - Number(b.amount) : a.interval === 'month' ? -1 : 1));
}

/** How the platform admin dresses a plan on the pricing cards. Lives under `features._display`, so it needs no migration. */
export interface PlanDisplay {
  /** One line under the plan name. */
  tagline: string;
  /** Marks the card "الأكثر اختيارًا". */
  popular: boolean;
  /** Marketing bullets, shown before the numeric limits. */
  bullets: string[];
}

export function planDisplay(features: Record<string, unknown> | null | undefined): PlanDisplay {
  const d = (features?._display ?? {}) as Partial<Record<keyof PlanDisplay, unknown>>;
  return {
    tagline: typeof d.tagline === 'string' ? d.tagline.trim() : '',
    popular: d.popular === true,
    bullets: Array.isArray(d.bullets) ? d.bullets.filter((b): b is string => typeof b === 'string' && b.trim() !== '').map((b) => b.trim()) : [],
  };
}

/** The `_display` block to save, or nothing when the admin left it all empty. */
export function displayToFeatures(d: Partial<PlanDisplay>): PlanDisplay | undefined {
  const out: PlanDisplay = { tagline: (d.tagline ?? '').trim(), popular: d.popular === true, bullets: (d.bullets ?? []).map((b) => b.trim()).filter(Boolean) };
  return out.tagline || out.popular || out.bullets.length ? out : undefined;
}

/** The active price of a plan for one billing interval (the cheapest, if several). */
export function priceFor(plan: Plan, interval: 'month' | 'year'): PlanPrice | undefined {
  return payablePrices(plan).find((p) => p.interval === interval);
}

/** Intervals at least one visible plan can be bought for, monthly first. */
export function availableIntervals(plans: Plan[]): ('month' | 'year')[] {
  return (['month', 'year'] as const).filter((i) => plans.some((p) => priceFor(p, i)));
}

/** Whole-percent saving of paying yearly instead of twelve months, or 0 when there is none to claim. */
export function yearlySavingPercent(plan: Plan): number {
  const m = priceFor(plan, 'month');
  const y = priceFor(plan, 'year');
  if (!m || !y || m.currency !== y.currency) return 0;
  const full = Number(m.amount) * 12;
  if (!(full > 0)) return 0;
  const pct = Math.round((1 - Number(y.amount) / full) * 100);
  return pct > 0 ? pct : 0;
}

/** The biggest yearly saving across plans, for the toggle's badge. */
export function bestYearlySaving(plans: Plan[]): number {
  return plans.reduce((best, p) => Math.max(best, yearlySavingPercent(p)), 0);
}

/** Cheapest plan first, so the cards read as a ladder whatever order the admin created them in. Plans without a price go last. */
export function orderPlans(plans: Plan[]): Plan[] {
  const monthly = (p: Plan) => {
    const prices = payablePrices(p);
    if (prices.length === 0) return Infinity;
    const first = prices[0];
    return first.interval === 'year' ? Number(first.amount) / 12 : Number(first.amount);
  };
  return [...plans].sort((a, b) => monthly(a) - monthly(b));
}

/** Limits as table rows: only the keys some plan sets, each plan's value as a short cell ("دون حد" when unset). */
export function comparisonRows(plans: Plan[]): { key: string; label: string; cells: string[] }[] {
  const keys = Object.keys(LIMITS).filter((k) => plans.some((p) => p.features?.[k] != null && p.features[k] !== false));
  return keys.map((key) => ({
    key,
    label: LIMIT_LABELS[key],
    cells: plans.map((p) => {
      const v = p.features?.[key];
      if (v == null || v === false || v === -1 || v === 'unlimited') return 'دون حد';
      return typeof v === 'number' ? v.toLocaleString('en-US') : String(v);
    }),
  }));
}

const LIMIT_LABELS: Record<string, string> = {
  max_users: 'عدد المستخدمين',
  max_doctors: 'عدد الأطباء',
  max_campaigns: 'عدد الحملات',
  max_sheet_links: 'ربط Google Sheet',
};

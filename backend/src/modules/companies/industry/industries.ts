/**
 * Industry templates: the words a company's dashboard uses and the optional features it starts with.
 *
 * The product began as a clinic call centre (Lead to Doctor); the same engine now serves any business. The
 * structure does not change between industries - only the words a person reads, and whether the clinic-only
 * features are offered. A company picks a template; the owner can then override any single word or feature.
 * Only the overrides are stored, so a template that gains a better word reaches every company that did not
 * choose its own.
 */

export const INDUSTRIES = ['clinic', 'kitchens', 'real_estate', 'sales', 'general'] as const;
export type Industry = (typeof INDUSTRIES)[number];
export const DEFAULT_INDUSTRY: Industry = 'clinic';

/** The lead statuses the whole system runs on (leads.status). A company renames them; it cannot add or remove one. */
export const LEAD_STATUS_KEYS = ['new', 'no_answer', 'very_interested', 'interested', 'not_interested', 'booked', 'examined', 'no_show', 'follow_up', 'unreachable'] as const;
export type LeadStatusKey = (typeof LEAD_STATUS_KEYS)[number];

/** Every word the dashboard takes from the company, singular and plural where the screens need both. */
export const TERM_KEYS = [
  'unit', // the level leads and campaigns belong to: the original's doctor
  'units',
  'campaign',
  'campaigns',
  'client',
  'clients',
  'service',
  'services',
  'booking',
  'bookings',
  'attended', // what happened at the booking: the original's "examined"
  'rep',
  'reps',
  'team_lead',
  'plan', // the follow-up after a booking: the original's treatment plan
  // The rest of the original's nouns (read from dashboard.leadtodoctor.com's app.js).
  'lead', // ليد
  'leads',
  'place', // the unit's premises: the original's clinic (صفحات العيادات، حسابات العيادات)
  'places',
  'visit', // what happens at the booking, as a noun: the original's "الكشف"
  'visits',
  'case', // a client who booked: the original's "حالة" (ملاحظات الحالات، بونص الحالة)
  'cases',
  'followup', // متابعة
  'followups',
  'reminder', // the call before the booking: مكالمة التذكير
  'pool', // leads nobody has pulled yet: المخزون
  'media_buyer',
  // The verbs on the rep's buttons.
  'act_book', // احجز
  'act_follow', // تابع
  'act_call', // اتصل
  'act_whatsapp', // واتساب
  'act_close', // اقفل الليد
  // Lead statuses: the stored key never changes (the flow runs on it), only the word a person reads.
  'status_new',
  'status_no_answer',
  'status_very_interested',
  'status_interested',
  'status_not_interested',
  'status_booked',
  'status_examined',
  'status_no_show',
  'status_follow_up',
  'status_unreachable',
  // Outcomes of the reminder call, and a booking whose attendance is not recorded yet.
  'reminder_confirmed',
  'reminder_no_answer',
  'reminder_cancelled',
  'reminder_rescheduled',
  'attendance_pending',
] as const;
export type TermKey = (typeof TERM_KEYS)[number];
export type Terms = Record<TermKey, string>;

/** The clinic-only parts of the original, offered per company. */
export const FEATURE_KEYS = [
  'plan_followup', // الخطة العلاجية: chasing a started plan after the visit
  'unit_report', // تقرير الدكتور: the printable report for the clinic
  'unit_portal', // لينك العيادة: the clinic's own read-only page
  'public_form', // /dr/<slug>: the public form that creates leads
  'call_recording', // تسجيل المكالمات: the app finds and uploads each lead call's recording; a missing one alerts the CRM Admin
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type Features = Record<FeatureKey, boolean>;

export const TERM_MAX_LENGTH = 40;

const COMMON = {
  campaign: 'حملة',
  campaigns: 'الحملات',
  client: 'عميل',
  clients: 'العملاء',
  rep: 'Call Center',
  reps: 'Call Center',
  team_lead: 'رئيس فريق',
  lead: 'ليد',
  leads: 'الليدز',
  followup: 'متابعة',
  followups: 'المتابعات',
  reminder: 'مكالمة التذكير',
  pool: 'المخزون',
  media_buyer: 'ميديا باير',
  act_book: 'احجز',
  act_follow: 'تابع',
  act_call: 'اتصل',
  act_whatsapp: 'واتساب',
  act_close: 'أغلق الليد',
  status_new: 'لم يُتصل به بعد',
  status_no_answer: 'لم يرد',
  status_very_interested: 'مهتم جداً',
  status_interested: 'مهتم',
  status_not_interested: 'غير مهتم',
  status_no_show: 'لم يحضر',
  status_follow_up: 'متابعة لاحقة',
  status_unreachable: 'مغلق - لا يرد',
  reminder_confirmed: 'أكّد الحضور',
  reminder_no_answer: 'لم يرد',
  reminder_cancelled: 'ألغى الحجز',
  reminder_rescheduled: 'طلب التأجيل',
  attendance_pending: 'يحتاج تسجيل',
} as const;

const NO_CLINIC_FEATURES: Features = { plan_followup: false, unit_report: false, unit_portal: false, public_form: false, call_recording: true };

export const PRESETS: Record<Industry, { label: string; terms: Terms; features: Features }> = {
  clinic: {
    label: 'عيادات ومراكز طبية',
    // The original dashboard's own words, so an existing clinic sees no change.
    terms: { ...COMMON, unit: 'دكتور', units: 'الأطباء', service: 'خدمة', services: 'الخدمات', booking: 'حجز', bookings: 'الحجوزات', attended: 'تم الكشف', plan: 'الخطة العلاجية', place: 'عيادة', places: 'العيادات', visit: 'كشف', visits: 'الكشوفات', case: 'حالة', cases: 'الحالات', status_booked: 'تم الحجز', status_examined: 'تم الكشف' },
    features: { plan_followup: true, unit_report: true, unit_portal: true, public_form: true, call_recording: true },
  },
  kitchens: {
    label: 'مطابخ وأثاث',
    // A kitchen showroom's path: the lead books a home visit to take measurements, then gets a design and a quote.
    terms: {
      ...COMMON,
      unit: 'فرع', units: 'الفروع', place: 'معرض', places: 'المعارض',
      service: 'منتج', services: 'المنتجات', case: 'طلب', cases: 'الطلبات',
      booking: 'معاينة', bookings: 'المعاينات', visit: 'معاينة', visits: 'المعاينات',
      attended: 'تمت المعاينة', plan: 'متابعة التعاقد',
      reminder: 'مكالمة تأكيد المعاينة', team_lead: 'مشرف المبيعات',
      act_book: 'احجز معاينة',
      status_very_interested: 'جاهز للمعاينة', status_booked: 'تم حجز المعاينة', status_examined: 'تمت المعاينة',
      status_no_show: 'لم تتم المعاينة', status_follow_up: 'ينتظر عرض السعر',
      reminder_confirmed: 'أكّد المعاينة', reminder_cancelled: 'ألغى المعاينة', reminder_rescheduled: 'طلب تأجيل المعاينة',
      attendance_pending: 'لم تُسجَّل المعاينة',
    },
    features: NO_CLINIC_FEATURES,
  },
  real_estate: {
    label: 'عقارات',
    // A developer or a brokerage: leads come per project, the visit is a site viewing, the close is the contract.
    terms: {
      ...COMMON,
      unit: 'مشروع', units: 'المشاريع', place: 'موقع', places: 'المواقع',
      service: 'وحدة', services: 'الوحدات', case: 'صفقة', cases: 'الصفقات',
      booking: 'معاينة', bookings: 'المعاينات', visit: 'معاينة', visits: 'المعاينات',
      attended: 'عاين', plan: 'متابعة التعاقد',
      reminder: 'مكالمة تأكيد المعاينة', team_lead: 'مدير المبيعات',
      act_book: 'احجز معاينة',
      status_very_interested: 'متفق', status_not_interested: 'غير متفق', status_booked: 'حجز معاينة',
      status_examined: 'عاين', status_no_show: 'لم يعاين', status_follow_up: 'يحتاج متابعة',
      reminder_confirmed: 'أكّد المعاينة', reminder_cancelled: 'ألغى المعاينة', reminder_rescheduled: 'طلب تأجيل المعاينة',
      attendance_pending: 'لم تُسجَّل المعاينة',
    },
    features: NO_CLINIC_FEATURES,
  },
  sales: {
    label: 'مبيعات وخدمات',
    // A sales team selling a product or a service: the visit is a meeting, the close is a deal after an offer.
    terms: {
      ...COMMON,
      unit: 'مشروع', units: 'المشاريع', place: 'فرع', places: 'الفروع',
      service: 'خدمة', services: 'الخدمات', case: 'صفقة', cases: 'الصفقات',
      booking: 'موعد', bookings: 'المواعيد', visit: 'اجتماع', visits: 'الاجتماعات',
      attended: 'تم الاجتماع', plan: 'متابعة العرض',
      reminder: 'مكالمة تأكيد الموعد', team_lead: 'مدير المبيعات',
      act_book: 'حدّد موعدًا',
      status_very_interested: 'مؤهَّل', status_booked: 'تم تحديد موعد', status_examined: 'تم الاجتماع',
      status_no_show: 'لم يحضر الموعد', status_follow_up: 'ينتظر العرض',
      reminder_confirmed: 'أكّد الموعد', reminder_cancelled: 'ألغى الموعد', reminder_rescheduled: 'طلب تأجيل الموعد',
      attendance_pending: 'لم يُسجَّل الحضور',
    },
    features: NO_CLINIC_FEATURES,
  },
  general: {
    label: 'مجال آخر',
    // Neutral words for any other business; the owner names the field at sign-up and renames anything here.
    terms: {
      ...COMMON,
      unit: 'قسم', units: 'الأقسام', place: 'فرع', places: 'الفروع',
      service: 'خدمة', services: 'الخدمات', case: 'حالة', cases: 'الحالات',
      booking: 'موعد', bookings: 'المواعيد', visit: 'زيارة', visits: 'الزيارات',
      attended: 'حضر الموعد', plan: 'المتابعة بعد الموعد',
      reminder: 'مكالمة تأكيد الموعد',
      act_book: 'احجز موعدًا',
      status_booked: 'تم تحديد موعد', status_examined: 'حضر الموعد', status_no_show: 'لم يحضر الموعد',
      reminder_confirmed: 'أكّد الموعد', reminder_cancelled: 'ألغى الموعد', reminder_rescheduled: 'طلب التأجيل',
    },
    features: NO_CLINIC_FEATURES,
  },
};

export const isIndustry = (v: unknown): v is Industry => typeof v === 'string' && (INDUSTRIES as readonly string[]).includes(v);

/** The industry a stored value means; anything unknown reads as the original product (clinic). */
export const industryOf = (v: unknown): Industry => (isIndustry(v) ? v : DEFAULT_INDUSTRY);

/** The words and features a company actually sees: its template, then its own overrides on top. */
export function effectiveProfile(industry: unknown, terms: unknown, features: unknown): { industry: Industry; terms: Terms; features: Features } {
  const key = industryOf(industry);
  const preset = PRESETS[key];
  const out = { industry: key, terms: { ...preset.terms }, features: { ...preset.features } };
  if (terms && typeof terms === 'object') {
    for (const k of TERM_KEYS) {
      const v = (terms as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.trim()) out.terms[k] = v.trim();
    }
  }
  if (features && typeof features === 'object') {
    for (const k of FEATURE_KEYS) {
      const v = (features as Record<string, unknown>)[k];
      if (typeof v === 'boolean') out.features[k] = v;
    }
  }
  return out;
}

/**
 * Applies an owner's change to the stored overrides. A value sets that word or feature; `null` drops the
 * override so the template's value shows again. Returns the new overrides (null when none are left), or the
 * reason the change is refused, in the dashboard's Arabic.
 */
export function applyTermChanges(current: unknown, change: Record<string, unknown>): { ok: true; value: Partial<Terms> | null } | { ok: false; message: string } {
  const next: Partial<Terms> = { ...(current && typeof current === 'object' ? (current as Partial<Terms>) : {}) };
  for (const [k, v] of Object.entries(change)) {
    if (!(TERM_KEYS as readonly string[]).includes(k)) return { ok: false, message: `المصطلح "${k}" غير معروف` };
    const key = k as TermKey;
    if (v === null) {
      delete next[key];
      continue;
    }
    if (typeof v !== 'string' || !v.trim()) return { ok: false, message: 'يجب ألا يكون المصطلح فارغًا' };
    if (v.trim().length > TERM_MAX_LENGTH) return { ok: false, message: `المصطلح لازم يكون ${TERM_MAX_LENGTH} حرف أو أقل` };
    next[key] = v.trim();
  }
  return { ok: true, value: Object.keys(next).length ? next : null };
}

export function applyFeatureChanges(current: unknown, change: Record<string, unknown>): { ok: true; value: Partial<Features> | null } | { ok: false; message: string } {
  const next: Partial<Features> = { ...(current && typeof current === 'object' ? (current as Partial<Features>) : {}) };
  for (const [k, v] of Object.entries(change)) {
    if (!(FEATURE_KEYS as readonly string[]).includes(k)) return { ok: false, message: `الميزة "${k}" غير معروفة` };
    const key = k as FeatureKey;
    if (v === null) delete next[key];
    else if (typeof v === 'boolean') next[key] = v;
    else return { ok: false, message: 'يجب أن تكون الميزة مفعّلة أو متوقفة' };
  }
  return { ok: true, value: Object.keys(next).length ? next : null };
}

/** A company's word for each lead status, read from its effective terms. */
export const statusLabelsOf = (terms: Terms): Record<LeadStatusKey, string> =>
  Object.fromEntries(LEAD_STATUS_KEYS.map((k) => [k, terms[`status_${k}` as TermKey]])) as Record<LeadStatusKey, string>;

/** The template list for a sign-up or settings screen. */
export const industryList = () => INDUSTRIES.map((key) => ({ key, label: PRESETS[key].label, terms: PRESETS[key].terms, features: PRESETS[key].features }));

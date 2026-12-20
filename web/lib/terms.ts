/**
 * The company's own words (GET /api/auth/me → company.terms) and the small amount of Arabic grammar needed to
 * put them into the original's sentences. With the clinic template every sentence comes out exactly as the
 * original dashboard wrote it; another industry gets the same sentence with its own words.
 */

export const TERM_KEYS = [
  'unit', 'units', 'campaign', 'campaigns', 'client', 'clients', 'service', 'services',
  'booking', 'bookings', 'attended', 'rep', 'reps', 'team_lead', 'plan',
  'lead', 'leads', 'place', 'places', 'visit', 'visits', 'case', 'cases', 'followup', 'followups', 'reminder', 'pool', 'media_buyer',
  'act_book', 'act_follow', 'act_call', 'act_whatsapp', 'act_close',
  'status_new', 'status_no_answer', 'status_very_interested', 'status_interested', 'status_not_interested',
  'status_booked', 'status_examined', 'status_no_show', 'status_follow_up', 'status_unreachable',
  'reminder_confirmed', 'reminder_no_answer', 'reminder_cancelled', 'reminder_rescheduled', 'attendance_pending',
] as const;
export type TermKey = (typeof TERM_KEYS)[number];
export type Terms = Record<TermKey, string>;

export const FEATURE_KEYS = ['plan_followup', 'unit_report', 'unit_portal', 'public_form', 'call_recording'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type Features = Record<FeatureKey, boolean>;

/** The clinic template (backend industry/industries.ts): the original's words, used when the API sends none. */
export const CLINIC_TERMS: Terms = {
  unit: 'دكتور', units: 'الأطباء', campaign: 'حملة', campaigns: 'الحملات', client: 'عميل', clients: 'العملاء',
  service: 'خدمة', services: 'الخدمات', booking: 'حجز', bookings: 'الحجوزات', attended: 'تم الكشف',
  rep: 'Call Center', reps: 'Call Center', team_lead: 'رئيس فريق', plan: 'الخطة العلاجية',
  lead: 'ليد', leads: 'الليدز', place: 'عيادة', places: 'العيادات', visit: 'كشف', visits: 'الكشوفات',
  case: 'حالة', cases: 'الحالات', followup: 'متابعة', followups: 'المتابعات', reminder: 'مكالمة التذكير',
  pool: 'المخزون', media_buyer: 'ميديا باير',
  act_book: 'احجز', act_follow: 'تابع', act_call: 'اتصل', act_whatsapp: 'واتساب', act_close: 'أغلق الليد',
  status_new: 'لم يُتصل به بعد', status_no_answer: 'لم يرد', status_very_interested: 'مهتم جداً', status_interested: 'مهتم',
  status_not_interested: 'غير مهتم', status_booked: 'تم الحجز', status_examined: 'تم الكشف', status_no_show: 'لم يحضر',
  status_follow_up: 'متابعة لاحقة', status_unreachable: 'مغلق - لا يرد',
  reminder_confirmed: 'أكّد الحضور', reminder_no_answer: 'لم يرد', reminder_cancelled: 'ألغى الحجز',
  reminder_rescheduled: 'طلب التأجيل', attendance_pending: 'يحتاج تسجيل',
};
export const ALL_FEATURES: Features = { plan_followup: true, unit_report: true, unit_portal: true, public_form: true, call_recording: true };

/** The company's word for a stored lead status or reminder outcome; an unknown value shows as it is. */
export function outcomeLabel(value: string | null | undefined, t: Terms): string {
  if (!value) return '';
  const key = (value.startsWith('reminder_') ? value : `status_${value}`) as TermKey;
  return t[key] ?? (value === 'won' ? 'تم بنجاح' : value);
}

const AL = 'ال';

/** "دكتور" → "الدكتور"; a word that already has the article, or several words, is left as it is. */
export const withAl = (w: string) => (w.startsWith(AL) || /\s/.test(w) ? w : AL + w);

/** "الأطباء" → "أطباء" (for "لا يوجد أطباء بعد"). */
export const withoutAl = (w: string) => (w.startsWith(AL) && w.length > AL.length + 1 ? w.slice(AL.length) : w);

/** "دكتور" → "للدكتور": the preposition ل joined to the word with its article. */
export const lil = (w: string) => 'ل' + withAl(w).replace(/^ا/, '');

/** A word ending in ة is treated as feminine (خدمة، معاينة), everything else as masculine (منتج، فرع). */
export const isFeminine = (w: string) => /ة$/.test(w.trim().split(/\s+/)[0] ?? '');

/** Picks the masculine or feminine form of a word that agrees with `w`: g('خدمة', 'جديد', 'جديدة') → 'جديدة'. */
export const g = (w: string, masculine: string, feminine: string) => (isFeminine(w) ? feminine : masculine);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads terms from the API, falling back to the clinic words for anything missing or malformed. */
export function readTerms(raw: unknown): Terms {
  const out = { ...CLINIC_TERMS };
  if (isObject(raw)) for (const k of TERM_KEYS) if (typeof raw[k] === 'string' && (raw[k] as string).trim()) out[k] = (raw[k] as string).trim();
  return out;
}

export function readFeatures(raw: unknown): Features {
  const out = { ...ALL_FEATURES };
  if (isObject(raw)) for (const k of FEATURE_KEYS) if (typeof raw[k] === 'boolean') out[k] = raw[k] as boolean;
  return out;
}

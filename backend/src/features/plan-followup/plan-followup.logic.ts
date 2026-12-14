/** After the visit: the rules for chasing the clients who were examined and have not started the plan. */

/** Days after the visit the first ring is suggested for. None: it can happen at once. */
export const FIRST_AFTER_DAYS = 0;
export const EVERY_DAYS = 7;
export const NO_ANSWER_AFTER_DAYS = 2;
export const MAX_TRIES = 4;
/** How far ahead a rep may push the next ring. */
export const MAX_AHEAD_DAYS = 90;
export const MAX_NOTE = 300;
export const DOUBLE_TAP_MS = 30 * 1000;
/**
 * Days without any word with the client (a ring, a note, or the visit itself) after which the rep who holds the case
 * is told on the phone to call them.
 */
export const STALE_AFTER_DAYS = 7;
/** A line written on the case by the rep (or the dashboard), with no ring behind it: no try is spent, no date moves. */
export const NOTE_OUTCOME = 'note';

export const OUTCOMES = ['will_start', 'undecided', 'no_answer', 'started', 'not_continuing'] as const;
/** The ones that use up a try. */
export const TRY_OUTCOMES = ['will_start', 'undecided', 'no_answer'];
/** The ones that claim the client said something, and so need the evidence. */
export const GUARDED_OUTCOMES = ['will_start', 'undecided', 'started', 'not_continuing'];
/** The ones where the rep may name the day of the next ring. */
export const DATED_OUTCOMES = ['will_start', 'undecided'];

export const OUTCOME_LABELS: Record<string, string> = {
  will_start: 'سيبدأ',
  undecided: 'لم يقرر بعد، متابعة لاحقة',
  no_answer: 'لم يرد',
  started: 'بدأ الخطة',
  not_continuing: 'لن يستمر',
  note: 'ملاحظة',
};

/** What a rep may give as the reason; the rest are the system's and the dashboard's. */
export const REP_CLOSE_REASONS = ['price', 'other_clinic', 'not_needed', 'other'];
export const CLOSE_REASON_LABELS: Record<string, string> = {
  price: 'السعر',
  other_clinic: 'ذهب إلى عيادة أخرى',
  not_needed: 'لا يحتاج حاليًا',
  other: 'سبب آخر',
  tries_exhausted: 'انتهت المحاولات',
  admin: 'أُغلقت من لوحة التحكم',
  twin_started: 'بدأ الخطة في زيارة أخرى',
  twin_newer: 'يُتابع في زيارته الأحدث',
};

export const REP_TABS = ['pending', 'started', 'closed'] as const;
export const ADMIN_STATES = ['pending', 'started', 'closed', 'all'];

/** Whole days from one 'YYYY-MM-DD' to another. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** Digits of a typed search, Arabic-Indic folded, leading zeros dropped (stored numbers may carry the country code). */
export function searchDigits(text: string) {
  // Arabic and Persian digits count as digits, and a number is matched on its national part: "010…", "+2010…",
  // "002010…" and "2010…" all find the same client, however the number was stored.
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .replace(/^(00)?20(?=1\d{6,})/, '')
    .replace(/^0+/, '');
}

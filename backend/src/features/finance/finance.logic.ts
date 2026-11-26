import { latinDigits, toCanonicalPhone } from '../../common/phone/phone';

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-\d{2}$/;

export const SETTING_KEYS = { bonusPerCase: 'fin.bonus_per_case', badgeBonus: 'fin.badge_bonus' } as const;
export const SETTING_DEFAULTS = { bonusPerCase: 100, badgeBonus: 0 };

export const FLAG_LABELS: Record<string, string> = {
  duplicate: 'مكرر',
  unknown_rep: 'موظف غير مسجّل في النظام',
  team: 'الفريق',
  unnamed: 'من غير اسم',
  unknown_clinic: 'عيادة غير مسجّلة في النظام',
  attendance_cleared: 'أُلغي الكشف',
  needs_data: 'ناقص بيانات',
  rep_conflict: 'الحجز باسم موظف آخر',
};

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** '' / null -> null, a number -> itself, anything else -> NaN (so the caller can refuse it). */
export function num(value: unknown): number | null {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

export function str(value: unknown, max: number): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

export function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function nextMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export interface SalaryTerms { salary: number | null; joined_on: string | null; left_on: string | null }

/**
 * Days of `month` the employee was on the books: from the day they joined to the day they left, both inclusive,
 * clipped to the month. Calendar days, not attendance.
 */
export function daysOnBooks(e: SalaryTerms, month: string) {
  const total = daysInMonth(month);
  const first = `${month}-01`;
  const last = `${month}-${String(total).padStart(2, '0')}`;
  if (e.joined_on && e.joined_on > last) return 0;
  if (e.left_on && e.left_on < first) return 0;
  const from = e.joined_on && e.joined_on > first ? e.joined_on : first;
  const to = e.left_on && e.left_on < last ? e.left_on : last;
  if (to < from) return 0;
  return Number(to.slice(8, 10)) - Number(from.slice(8, 10)) + 1;
}

/** Salary / days in the month x days on the books. */
export function proratedSalary(e: SalaryTerms, month: string) {
  const salary = Number(e.salary) || 0;
  const total = daysInMonth(month);
  const days = daysOnBooks(e, month);
  return { days, total, salary: round2((salary / total) * days) };
}

/** Every Egyptian number a case carries, as `01…`: a cell may hold two numbers, separated by anything or by nothing. */
export function phonesOfCase(raw: unknown): string[] {
  const out: string[] = [];
  const add = (p: string | null) => { if (p && !out.includes(p)) out.push(p); };
  for (const chunk of String(raw || '').split(/[\n\r,،\/;|]+/)) {
    if (!chunk.trim()) continue;
    const one = toCanonicalPhone(chunk);
    if (one) { add(one); continue; }
    const digits = latinDigits(chunk).replace(/\D/g, '');
    for (const m of digits.match(/(?:0020|20)?0?1[0125]\d{8}/g) || []) add(toCanonicalPhone(m));
  }
  return out;
}

/** A name as it is compared: the spellings reps mix (ى/ي، أ/ا، ة/ه) folded, diacritics and spaces squeezed. */
export function nameKey(name: unknown): string {
  return String(name || '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[ىي]/g, 'ي')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ً-ْ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function addFlag(flags: string | null | undefined, flag: string) {
  const set = new Set(String(flags || '').split(',').filter(Boolean));
  set.add(flag);
  return [...set].join(',');
}

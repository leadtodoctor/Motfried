import { latinDigits, toCanonicalPhone } from '../../common/phone/phone';

/** What a stranger may put into a doctor's public registration form: strict about shape, silent about anything stored. */
export const MIN_NAME_LETTERS = 2;
export const MAX_NAME_CHARS = 80;
export const MAX_NOTE_CHARS = 300;
export const MIN_FILL_MS = 3000;
export const MAX_FILL_MS = 12 * 60 * 60 * 1000;

const letterCount = (v: unknown) => (String(v ?? '').match(/[\p{L}]/gu) || []).length;
const looksLikePhone = (v: unknown) => latinDigits(v).replace(/\D/g, '').length >= 7;

export type FormCheck = { ok: true; values: { name: string; phone: string; whatsapp: string; note: string } } | { ok: false; errors: Record<string, string> };

/** Every failing field at once, so a visitor fixes everything in one go. */
export function validateSubmission(raw: any): FormCheck {
  const errors: Record<string, string> = {};
  const body = raw || {};
  const name = String(body.name ?? '').trim().slice(0, MAX_NAME_CHARS);
  if (!name) errors.name = 'أدخل اسمك';
  else if (looksLikePhone(name) && letterCount(name) < MIN_NAME_LETTERS) errors.name = 'هذا رقم وليس اسمًا، أدخل اسمك';
  else if (letterCount(name) < MIN_NAME_LETTERS) errors.name = 'أدخل اسمك كاملًا';

  const phoneInput = String(body.phone ?? '').trim();
  const phone = phoneInput ? toCanonicalPhone(phoneInput) : null;
  if (!phoneInput) errors.phone = 'أدخل رقم هاتفك';
  else if (!phone) errors.phone = letterCount(phoneInput) >= MIN_NAME_LETTERS ? 'هذا اسم وليس رقمًا، أدخل رقم هاتفك' : 'الرقم غير صحيح؛ أدخله كاملًا، وابدأ بمفتاح الدولة إن لم يكن مصريًا';

  const waInput = String(body.whatsapp ?? '').trim();
  let whatsapp: string | null = null;
  if (waInput) {
    whatsapp = toCanonicalPhone(waInput);
    if (!whatsapp) errors.whatsapp = letterCount(waInput) >= MIN_NAME_LETTERS ? 'هذا اسم وليس رقمًا' : 'رقم الواتساب غير صحيح؛ أدخله كاملًا، وابدأ بمفتاح الدولة إن لم يكن مصريًا';
  }
  if (Object.keys(errors).length || !phone) return { ok: false, errors };
  return { ok: true, values: { name: name.replace(/\s{2,}/g, ' '), phone, whatsapp: whatsapp || phone, note: String(body.note ?? '').trim().slice(0, MAX_NOTE_CHARS) } };
}

/** 'honeypot' | 'too_fast' | 'stale' when the post looks like a machine, else null. The visitor is never told which. */
export function botSignal(raw: any, now = Date.now()): string | null {
  const body = raw || {};
  if (String(body.website ?? '').trim()) return 'honeypot';
  const openedAt = Number(body.openedAt);
  if (!Number.isFinite(openedAt) || openedAt <= 0) return null;
  const elapsed = now - openedAt;
  if (elapsed < 0) return null;
  if (elapsed < MIN_FILL_MS) return 'too_fast';
  if (elapsed > MAX_FILL_MS) return 'stale';
  return null;
}

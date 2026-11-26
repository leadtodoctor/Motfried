/**
 * One set of checks for every form: phone numbers (the server's own rules in backend/src/common/phone/phone.ts),
 * email, password, names, links and numbers. Each check returns an Arabic message, or null when the value is fine.
 */

const EGYPT_PHONE_RE = /^01[0125]\d{8}$/;

/** Arab countries the server accepts: dialling code, the allowed lengths after it, and how the number starts. */
const ARAB_COUNTRIES: { code: string; lengths: number[]; first: RegExp }[] = [
  { code: '249', lengths: [9], first: /^[19]/ },
  { code: '966', lengths: [9], first: /^5/ },
  { code: '971', lengths: [9], first: /^5/ },
  { code: '965', lengths: [8], first: /^[569]/ },
  { code: '974', lengths: [8], first: /^[3567]/ },
  { code: '973', lengths: [8], first: /^[36]/ },
  { code: '968', lengths: [8], first: /^[79]/ },
  { code: '962', lengths: [9], first: /^7/ },
  { code: '961', lengths: [7, 8], first: /^[378]/ },
  { code: '963', lengths: [9], first: /^9/ },
  { code: '964', lengths: [10], first: /^7/ },
  { code: '970', lengths: [9], first: /^5/ },
  { code: '972', lengths: [9], first: /^5/ },
  { code: '967', lengths: [9], first: /^7/ },
  { code: '218', lengths: [9], first: /^9/ },
  { code: '216', lengths: [8], first: /^[2459]/ },
  { code: '213', lengths: [9], first: /^[567]/ },
  { code: '212', lengths: [9], first: /^[67]/ },
  { code: '222', lengths: [8], first: /^[234]/ },
  { code: '252', lengths: [8, 9], first: /^[69]/ },
  { code: '253', lengths: [8], first: /^7/ },
  { code: '269', lengths: [7], first: /^[34]/ },
];

/** Arabic-Indic and Persian digits as Latin ones. */
export const latinDigits = (v: string) =>
  v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

/** The canonical number (01xxxxxxxxx, or +<code><number> for an Arab country), or null when it is not one. */
export function canonicalPhone(value: string): string | null {
  const raw = latinDigits(value ?? '').trim();
  if (!raw || /[^\d\s+()\-.]/.test(raw)) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  let eg = d;
  if (eg.startsWith('20')) {
    eg = eg.slice(2);
    if (!eg.startsWith('0')) eg = `0${eg}`;
  }
  if (eg.length === 10 && eg.startsWith('1')) eg = `0${eg}`;
  if (EGYPT_PHONE_RE.test(eg)) return eg;
  for (const c of ARAB_COUNTRIES) {
    if (!d.startsWith(c.code)) continue;
    let rest = d.slice(c.code.length);
    if (rest.length === Math.max(...c.lengths) + 1 && rest.startsWith('0')) rest = rest.slice(1);
    return c.lengths.includes(rest.length) && c.first.test(rest) ? `+${c.code}${rest}` : null;
  }
  return null;
}

type Opt = { required?: boolean; label?: string };
const req = (v: string, o: Opt, what: string) => (!v.trim() ? (o.required ? `${o.label ?? what} مطلوب` : '') : null);

/** A mobile number: Egyptian (01…) or an Arab country with its code (+966…). */
export function phoneError(value: string, o: Opt = {}): string | null {
  const empty = req(value ?? '', o, 'رقم الهاتف');
  if (empty !== null) return empty || null;
  if (/[a-zA-Zء-ي]/.test(value)) return `${o.label ?? 'رقم الهاتف'} يجب أن يحتوي على أرقام فقط`;
  return canonicalPhone(value) ? null : `${o.label ?? 'رقم الهاتف'} غير صحيح، مثال: 01012345678 أو +966501234567`;
}

/** A landline or any other number: digits only, 6 to 15 of them. */
export function landlineError(value: string, o: Opt = {}): string | null {
  const empty = req(value ?? '', o, 'رقم الهاتف');
  if (empty !== null) return empty || null;
  const d = latinDigits(value).replace(/[\s+()\-.]/g, '');
  return /^\d{6,15}$/.test(d) ? null : `${o.label ?? 'رقم الهاتف'} غير صحيح: من 6 إلى 15 رقمًا`;
}

const EMAIL_RE = /^[^\s@"'<>()[\]\\,;:]+@[^\s@"'<>()[\]\\,;:]+\.[a-zA-Z]{2,}$/;
export function emailError(value: string, o: Opt = {}): string | null {
  const empty = req(value ?? '', o, 'البريد الإلكتروني');
  if (empty !== null) return empty || null;
  const v = value.trim();
  if (v.length > 255) return 'البريد الإلكتروني طويل جدًا';
  if (/[؀-ۿ]/.test(v)) return 'البريد الإلكتروني يُكتب بحروف إنجليزية';
  return EMAIL_RE.test(v) && !v.includes('..') ? null : 'البريد الإلكتروني غير صحيح، مثال: name@company.com';
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
/** The server's password rule (8 to 128 characters, not the phone number), plus a letter and a digit. */
export function passwordError(value: string, o: Opt & { phone?: string } = {}): string | null {
  const empty = req(value ?? '', o, 'كلمة المرور');
  if (empty !== null) return empty || null;
  if (value.length < PASSWORD_MIN) return `كلمة المرور يجب أن تتكون من ${PASSWORD_MIN} أحرف على الأقل`;
  if (value.length > PASSWORD_MAX) return `كلمة المرور يجب ألا تتجاوز ${PASSWORD_MAX} حرفًا`;
  if (/\s/.test(value)) return 'كلمة المرور يجب ألا تحتوي على مسافات';
  if (!/[A-Za-zء-ي]/.test(value) || !/\d/.test(latinDigits(value))) return 'كلمة المرور يجب أن تحتوي على حروف وأرقام معًا';
  const asPhone = canonicalPhone(value);
  if (asPhone && (!o.phone || canonicalPhone(o.phone) === asPhone)) return 'لا يمكن أن تكون كلمة المرور رقم هاتف';
  return null;
}

/** A person's or a place's name: 2 to `max` characters, with letters, not only digits or symbols. */
export function nameError(value: string, o: Opt & { max?: number } = {}): string | null {
  const empty = req(value ?? '', o, 'الاسم');
  if (empty !== null) return empty || null;
  const v = value.trim();
  const max = o.max ?? 100;
  if (v.length < 2) return `${o.label ?? 'الاسم'} قصير جدًا`;
  if (v.length > max) return `${o.label ?? 'الاسم'} يجب ألا يتجاوز ${max} حرفًا`;
  if (!/[A-Za-zء-ي]/.test(v)) return `${o.label ?? 'الاسم'} يجب أن يحتوي على حروف`;
  if (canonicalPhone(v)) return `${o.label ?? 'الاسم'} لا يمكن أن يكون رقم هاتف`;
  return null;
}

/** Free text with a length cap. */
export function textError(value: string, o: Opt & { min?: number; max?: number } = {}): string | null {
  const empty = req(value ?? '', o, 'الحقل');
  if (empty !== null) return empty || null;
  const v = value.trim();
  if (o.min && v.length < o.min) return `${o.label ?? 'الحقل'} يجب أن يتكون من ${o.min} أحرف على الأقل`;
  if (o.max && v.length > o.max) return `${o.label ?? 'الحقل'} يجب ألا يتجاوز ${o.max} حرفًا`;
  return null;
}

/** An http(s) link; `https` demands the secure scheme. */
export function urlError(value: string, o: Opt & { https?: boolean } = {}): string | null {
  const empty = req(value ?? '', o, 'الرابط');
  if (empty !== null) return empty || null;
  try {
    const u = new URL(value.trim());
    if (o.https ? u.protocol !== 'https:' : !/^https?:$/.test(u.protocol)) return `يجب أن يبدأ ${o.label ?? 'الرابط'} بـ ${o.https ? 'https://' : 'http:// أو https://'}`;
    return null;
  } catch {
    return `${o.label ?? 'الرابط'} غير صحيح`;
  }
}

/** A whole or decimal number inside [min, max]. */
export function numberError(value: string, o: Opt & { min?: number; max?: number; integer?: boolean } = {}): string | null {
  const empty = req(value ?? '', o, 'الرقم');
  if (empty !== null) return empty || null;
  const v = latinDigits(value).trim();
  if (!(o.integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(v)) return `${o.label ?? 'القيمة'} يجب أن تكون رقمًا${o.integer ? ' صحيحًا' : ''}`;
  const n = Number(v);
  if (o.min !== undefined && n < o.min) return `${o.label ?? 'القيمة'} يجب ألا تقل عن ${o.min}`;
  if (o.max !== undefined && n > o.max) return `${o.label ?? 'القيمة'} يجب ألا تزيد عن ${o.max}`;
  return null;
}

/** Phone input props: the number keyboard, a length cap and no autocorrect. */
export const PHONE_INPUT = { inputMode: 'tel' as const, maxLength: 20, autoComplete: 'tel', dir: 'ltr' as const };

export const LINK_PASSWORD_MIN = 6;
/** The password of a shared results or clinic link: 6 to 64 characters, no spaces. */
export function linkPasswordError(value: string, o: Opt = {}): string | null {
  const empty = req(value ?? '', o, 'كلمة المرور');
  if (empty !== null) return empty || null;
  if (/\s/.test(value)) return 'كلمة المرور يجب ألا تحتوي على مسافات';
  if (value.length < LINK_PASSWORD_MIN) return `كلمة المرور يجب ألا تقل عن ${LINK_PASSWORD_MIN} أحرف`;
  if (value.length > 64) return 'كلمة المرور يجب ألا تتجاوز 64 حرفًا';
  return null;
}

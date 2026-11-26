import { ValidateBy, type ValidationOptions } from 'class-validator';
import { latinDigits, toCanonicalPhone } from '../phone/phone';

/**
 * Field checks shared by the DTOs, with the same rules and Arabic messages as the web forms (web/lib/validate.ts).
 * An empty or null value passes: pair them with @IsOptional / @IsNotEmpty for presence.
 */
const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** A mobile number: Egyptian (01…) or an Arab country with its code (+966…). */
export function IsPhone(label = 'رقم الهاتف', options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isPhone',
      validator: { validate: (v: unknown) => blank(v) || (typeof v === 'string' && !!toCanonicalPhone(v)) },
    },
    { message: `${label} غير صحيح، مثال: 01012345678 أو +966501234567`, ...options },
  );
}

/** A landline or any other number: 6 to 15 digits, with spaces, dashes or + allowed. */
export function IsLandline(label = 'رقم الهاتف', options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isLandline',
      validator: { validate: (v: unknown) => blank(v) || (typeof v === 'string' && /^\d{6,15}$/.test(latinDigits(v).replace(/[\s+()\-.]/g, ''))) },
    },
    { message: `${label} غير صحيح: من 6 إلى 15 رقمًا`, ...options },
  );
}

/** A new password: letters and digits together, no spaces (length is checked by MinLength/MaxLength). */
export function IsStrongPassword(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isStrongPassword',
      validator: {
        validate: (v: unknown) =>
          typeof v === 'string' && !/\s/.test(v) && /[A-Za-zء-ي]/.test(v) && /\d/.test(latinDigits(v)),
      },
    },
    { message: 'كلمة المرور يجب أن تحتوي على حروف وأرقام معًا ودون مسافات', ...options },
  );
}

/** An http(s) link. */
export function IsHttpUrl(label = 'الرابط', options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isHttpUrl',
      validator: {
        validate: (v: unknown) => {
          if (blank(v)) return true;
          try {
            return typeof v === 'string' && /^https?:$/.test(new URL(v.trim()).protocol);
          } catch {
            return false;
          }
        },
      },
    },
    { message: `${label} غير صحيح، يجب أن يبدأ بـ http:// أو https://`, ...options },
  );
}

/** A name: at least two characters with a letter in them, and not a phone number. */
export function IsPersonName(label = 'الاسم', options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isPersonName',
      validator: {
        validate: (v: unknown) => blank(v) || (typeof v === 'string' && v.trim().length >= 2 && /[A-Za-zء-ي]/.test(v) && !toCanonicalPhone(v)),
      },
    },
    { message: `${label} يجب أن يتكون من حرفين على الأقل ويحتوي على حروف`, ...options },
  );
}

export const EMAIL_MESSAGE = { message: 'البريد الإلكتروني غير صحيح، مثال: name@company.com' };
export const PASSWORD_LENGTH_MESSAGE = (min: number, max: number) => ({ message: `كلمة المرور يجب أن تكون بين ${min} و${max} حرفًا` });

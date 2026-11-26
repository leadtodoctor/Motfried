import type { DialogField, DialogValues } from '../components/ui/useDialogs';
import { emailError, passwordError, phoneError } from './validate';

/**
 * Editing an employee's account (PATCH /api/users/:id): the CRM Admin of the company, or the platform admin, changes
 * any of the employee's details - name, phone, WhatsApp, email and, when typed, a new password. Only what changed
 * is sent; an empty password box keeps the current one.
 */
export interface EditableUser {
  name: string;
  email: string;
  phone: string | null;
  whatsapp_phone?: string | null;
}

export const MIN_PASSWORD = 8;

export const memberFields = (u: EditableUser, phoneRequired = false): DialogField[] => [
  { name: 'name', label: 'الاسم', value: u.name, required: true },
  { name: 'phone', label: 'رقم الهاتف (للدخول من التطبيق)', type: 'tel', value: u.phone ?? '', required: phoneRequired, placeholder: '01xxxxxxxxx' },
  { name: 'whatsapp_phone', label: 'رقم الواتساب', type: 'tel', value: u.whatsapp_phone ?? '', placeholder: 'اتركه فارغًا إن كان رقم الهاتف نفسه' },
  { name: 'email', label: 'البريد الإلكتروني', type: 'email', value: u.email, required: true, autoComplete: 'off' },
  { name: 'password', label: 'كلمة مرور جديدة', type: 'password', autoComplete: 'new-password', hint: 'اتركها فارغة لتبقى كلمة المرور الحالية' },
];

export function memberCheck(v: DialogValues): string | null {
  return emailError(v.email, { required: true }) ?? passwordError(v.password, { phone: v.phone }) ?? phoneError(v.phone) ?? phoneError(v.whatsapp_phone ?? '', { label: 'رقم الواتساب' });
}

/** The PATCH body: only the fields that changed (an empty phone or WhatsApp clears it). */
export function memberChanges(u: EditableUser, v: DialogValues): Record<string, string | null> {
  const body: Record<string, string | null> = {};
  const name = v.name.trim();
  if (name && name !== u.name) body.name = name;
  const email = v.email.trim();
  if (email && email !== u.email) body.email = email;
  const phone = v.phone.trim();
  if (phone !== (u.phone ?? '')) body.phone = phone || null;
  const wa = (v.whatsapp_phone ?? '').trim();
  if (wa !== (u.whatsapp_phone ?? '')) body.whatsapp_phone = wa || null;
  if (v.password) body.password = v.password;
  return body;
}

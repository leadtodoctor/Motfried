/** What the sign-in page says when a reset link was refused or a password was just reset. */
export const RESET_ERRORS: Record<string, string> = {
  invalid: 'رابط إعادة التعيين غير صالح. اطلب رابطًا جديدًا من «نسيت كلمة المرور؟».',
  expired: 'انتهت صلاحية رابط إعادة التعيين. اطلب رابطًا جديدًا.',
  used: 'سبق استخدام هذا الرابط. اطلب رابطًا جديدًا إن لزم.',
};

export function resetErrorMessage(code: unknown): string {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(RESET_ERRORS, code) ? RESET_ERRORS[code] : '';
}

export const RESET_DONE = 'تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.';

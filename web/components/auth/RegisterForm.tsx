'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { CLINIC_SPECIALTIES, INDUSTRY_LABEL_MAX_LENGTH } from '../../lib/specialties';
import type { IndustryTemplate } from '../../lib/types';
import { Select } from '../ui/Select';

import { emailError, nameError, passwordError, phoneError, textError } from '../../lib/validate';

type Field = 'company_name' | 'industry' | 'specialty' | 'industry_label' | 'owner_name' | 'phone' | 'email' | 'password' | 'confirm';

/**
 * Company sign-up in two short steps: the company and its field, then the owner's account. Errors sit under the
 * field they belong to; going back keeps what was typed. On success the owner is signed in and starts by adding
 * their first units.
 */
export function RegisterForm({ industries }: { industries: IndustryTemplate[] }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState({ company_name: '', industry: '', specialty: '', industry_label: '', owner_name: '', phone: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const stepTwoFirst = useRef<HTMLInputElement>(null);

  /** A clinic registers under the clinic's name; every other field of work under the company's. */
  const nameLabel = values.industry === 'clinic' ? 'اسم العيادة' : 'اسم الشركة';

  const set = (k: Field, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function next(e: FormEvent) {
    e.preventDefault();
    const err: typeof errors = {};
    const company = nameError(values.company_name, { required: true, label: nameLabel, max: 255 });
    if (company) err.company_name = company;
    if (!values.industry) err.industry = 'يُرجى اختيار مجال الشركة';
    if (values.industry === 'clinic' && !values.specialty) err.specialty = 'يُرجى اختيار نوع العيادة';
    const label = values.industry === 'general' ? textError(values.industry_label, { required: true, label: 'اسم المجال', min: 2, max: INDUSTRY_LABEL_MAX_LENGTH }) : null;
    if (label) err.industry_label = label;
    setErrors(err);
    if (Object.keys(err).length) return;
    setStep(2);
    setTimeout(() => stepTwoFirst.current?.focus(), 0);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const err: typeof errors = {};
    const owner = nameError(values.owner_name, { required: true, label: 'الاسم الكامل' });
    if (owner) err.owner_name = owner;
    const phone = phoneError(values.phone, { required: true });
    if (phone) err.phone = phone;
    const email = emailError(values.email, { required: true });
    if (email) err.email = email;
    const password = passwordError(values.password, { required: true, phone: values.phone });
    if (password) err.password = password;
    if (!values.confirm) err.confirm = 'أعد كتابة كلمة المرور';
    else if (values.confirm !== values.password) err.confirm = 'كلمتا المرور غير متطابقتين';
    setErrors(err);
    if (Object.keys(err).length) return;

    setBusy(true);
    setFormError('');
    try {
      await apiRequest('/auth/register-company', {
        method: 'POST',
        body: {
          company_name: values.company_name.trim(),
          industry: values.industry,
          ...(values.industry === 'clinic' ? { specialty: values.specialty } : {}),
          ...(values.industry === 'general' ? { industry_label: values.industry_label.trim() } : {}),
          owner_name: values.owner_name.trim(),
          phone: values.phone.trim(),
          email: values.email.trim(),
          password: values.password,
        },
      });
      router.replace('/doctors'); // the first thing a new company needs: its first units
      router.refresh();
    } catch (ex) {
      setBusy(false);
      if (ex instanceof ApiError && ex.code === 'EMAIL_TAKEN') return setErrors({ email: ex.message });
      if (ex instanceof ApiError && (ex.code === 'PHONE_TAKEN' || ex.code === 'INVALID_PHONE')) return setErrors({ phone: ex.message });
      if (ex instanceof ApiError && (ex.code === 'SPECIALTY_REQUIRED' || ex.code === 'INDUSTRY_LABEL_REQUIRED')) {
        setStep(1);
        return setErrors(ex.code === 'SPECIALTY_REQUIRED' ? { specialty: ex.message } : { industry_label: ex.message });
      }
      if (ex instanceof ApiError && ex.code === 'WEAK_PASSWORD') return setErrors({ password: ex.message });
      setFormError(ex instanceof ApiError ? ex.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');
    }
  }

  const fieldError = (k: Field) =>
    errors[k] ? (
      <p className="error" id={`reg-${k}-error`} role="alert">
        {errors[k]}
      </p>
    ) : null;
  const describedBy = (k: Field) => (errors[k] ? `reg-${k}-error` : undefined);

  return (
    <div className="register">
      <ol className="register-steps" aria-label="خطوات التسجيل">
        <li aria-current={step === 1 ? 'step' : undefined} className={step > 1 ? 'done' : undefined}>
          <span>1</span> بيانات الشركة
        </li>
        <li aria-current={step === 2 ? 'step' : undefined}>
          <span>2</span> بيانات الحساب
        </li>
      </ol>

      {step === 1 ? (
        <form onSubmit={next} noValidate>
          <fieldset className="register-industries" aria-describedby={describedBy('industry')}>
            <legend>مجال الشركة</legend>
            <div className="industry-grid">
              {industries.map((i) => (
                <label key={i.key} className={`industry-card${values.industry === i.key ? ' selected' : ''}`}>
                  <input type="radio" name="industry" value={i.key} checked={values.industry === i.key} onChange={() => set('industry', i.key)} />
                  <strong>{i.label}</strong>
                  <span>
                    {i.terms.units}، {i.terms.bookings}، {i.terms.services}
                  </span>
                </label>
              ))}
            </div>
            <p className="register-note">تظهر هذه المصطلحات في لوحة التحكم، ويمكن تعديلها لاحقًا من إعدادات الشركة.</p>
            {fieldError('industry')}
          </fieldset>
          {values.industry === 'clinic' && (
            <div className="field">
              <label htmlFor="reg-specialty">نوع العيادة</label>
              <Select id="reg-specialty" className={values.specialty ? 'picked' : undefined} value={values.specialty} onChange={(e) => set('specialty', e.target.value)} aria-invalid={!!errors.specialty} aria-describedby={describedBy('specialty')}>
                <option value="">اختر نوع العيادة</option>
                {CLINIC_SPECIALTIES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </Select>
              {fieldError('specialty')}
              <p className="register-note">ستُضاف إلى حساب شركتك خدمات جاهزة لهذا النوع من العيادات، ويمكن تعديلها من صفحة الخدمات.</p>
            </div>
          )}
          {values.industry === 'general' && (
            <div className="field">
              <label htmlFor="reg-industry-label">اسم المجال</label>
              <input id="reg-industry-label" type="text" maxLength={INDUSTRY_LABEL_MAX_LENGTH} value={values.industry_label} onChange={(e) => set('industry_label', e.target.value)} aria-invalid={!!errors.industry_label} aria-describedby={describedBy('industry_label')} />
              {fieldError('industry_label')}
            </div>
          )}
          <div className="field">
            <label htmlFor="reg-company">{nameLabel}</label>
            <input id="reg-company" type="text" maxLength={255} autoComplete="organization" value={values.company_name} onChange={(e) => set('company_name', e.target.value)} aria-invalid={!!errors.company_name} aria-describedby={describedBy('company_name')} />
            {fieldError('company_name')}
          </div>
          <button type="submit" className="primary register-main">
            التالي
          </button>
        </form>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="reg-owner">الاسم الكامل</label>
            <input id="reg-owner" ref={stepTwoFirst} type="text" maxLength={255} autoComplete="name" value={values.owner_name} onChange={(e) => set('owner_name', e.target.value)} aria-invalid={!!errors.owner_name} aria-describedby={describedBy('owner_name')} />
            {fieldError('owner_name')}
          </div>
          <div className="field">
            <label htmlFor="reg-phone">رقم الهاتف المحمول</label>
            <input id="reg-phone" type="tel" inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" autoComplete="tel" maxLength={30} value={values.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={!!errors.phone} aria-describedby={describedBy('phone') ?? 'reg-phone-hint'} />
            {fieldError('phone') ?? (
              <p className="register-note" id="reg-phone-hint">
                سيُستخدم هذا الرقم لتسجيل الدخول.
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="reg-email">البريد الإلكتروني</label>
            <input id="reg-email" type="text" inputMode="email" dir="ltr" autoCapitalize="off" spellCheck={false} autoComplete="email" maxLength={255} value={values.email} onChange={(e) => set('email', e.target.value)} aria-invalid={!!errors.email} aria-describedby={describedBy('email')} />
            {fieldError('email')}
          </div>
          <div className="field">
            <label htmlFor="reg-password">كلمة السر</label>
            <input id="reg-password" type="password" autoComplete="new-password" maxLength={128} value={values.password} onChange={(e) => set('password', e.target.value)} aria-invalid={!!errors.password} aria-describedby={describedBy('password')} />
            {fieldError('password')}
          </div>
          <div className="field">
            <label htmlFor="reg-confirm">تأكيد كلمة السر</label>
            <input id="reg-confirm" type="password" autoComplete="new-password" maxLength={128} value={values.confirm} onChange={(e) => set('confirm', e.target.value)} aria-invalid={!!errors.confirm} aria-describedby={describedBy('confirm')} />
            {fieldError('confirm')}
          </div>
          {formError && (
            <p className="error" role="alert">
              {formError}
            </p>
          )}
          <div className="register-actions">
            <button type="button" onClick={() => setStep(1)} disabled={busy}>
              رجوع
            </button>
            <button type="submit" className="primary register-main" disabled={busy}>
              {busy ? 'جارٍ إنشاء حساب الشركة…' : 'تسجيل الشركة'}
            </button>
          </div>
        </form>
      )}

      <p className="register-switch">
        لديك حساب بالفعل؟ <Link href="/login">تسجيل الدخول</Link>
      </p>
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import type { IndustryTemplate } from '../../lib/types';

const MIN_PASSWORD = 8;
const digitsOf = (s: string) => s.replace(/\D/g, '');

type Field = 'company_name' | 'industry' | 'owner_name' | 'phone' | 'email' | 'password' | 'confirm';

/**
 * Company sign-up in two short steps: the company and its field, then the owner's account. Errors sit under the
 * field they belong to; going back keeps what was typed. On success the owner is signed in and starts by adding
 * their first units.
 */
export function RegisterForm({ industries }: { industries: IndustryTemplate[] }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState({ company_name: '', industry: '', owner_name: '', phone: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const stepTwoFirst = useRef<HTMLInputElement>(null);

  const set = (k: Field, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function next(e: FormEvent) {
    e.preventDefault();
    const err: typeof errors = {};
    if (values.company_name.trim().length < 2) err.company_name = 'اكتب اسم الشركة';
    if (!values.industry) err.industry = 'اختار مجال شركتك';
    setErrors(err);
    if (Object.keys(err).length) return;
    setStep(2);
    setTimeout(() => stepTwoFirst.current?.focus(), 0);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const err: typeof errors = {};
    if (values.owner_name.trim().length < 2) err.owner_name = 'اكتب اسمك';
    if (digitsOf(values.phone).length < 10) err.phone = 'اكتب رقم الموبايل كامل، زي 01xxxxxxxxx';
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) err.email = 'الإيميل مش مكتوب صح';
    if (values.password.length < MIN_PASSWORD) err.password = `كلمة السر لازم تكون ${MIN_PASSWORD} حروف أو أكتر`;
    else if (digitsOf(values.password) === digitsOf(values.phone) && digitsOf(values.phone)) err.password = 'كلمة السر ماينفعش تكون رقم تليفونك';
    if (values.confirm !== values.password) err.confirm = 'كلمتين السر مش زي بعض';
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
      if (ex instanceof ApiError && ex.code === 'WEAK_PASSWORD') return setErrors({ password: ex.message });
      setFormError(ex instanceof ApiError ? ex.message : 'حصلت مشكلة، جرّب تاني');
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
          <span>1</span> الشركة
        </li>
        <li aria-current={step === 2 ? 'step' : undefined}>
          <span>2</span> حسابك
        </li>
      </ol>

      {step === 1 ? (
        <form onSubmit={next} noValidate>
          <div className="field">
            <label htmlFor="reg-company">اسم الشركة</label>
            <input id="reg-company" type="text" maxLength={255} autoComplete="organization" value={values.company_name} onChange={(e) => set('company_name', e.target.value)} aria-invalid={!!errors.company_name} aria-describedby={describedBy('company_name')} autoFocus />
            {fieldError('company_name')}
          </div>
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
            <p className="register-note">الكلمات دي بتظهر في الداشبورد، وتقدر تغيّرها بعدين من إعدادات الشركة.</p>
            {fieldError('industry')}
          </fieldset>
          <button type="submit" className="primary register-main">
            التالي
          </button>
        </form>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="reg-owner">اسمك</label>
            <input id="reg-owner" ref={stepTwoFirst} type="text" maxLength={255} autoComplete="name" value={values.owner_name} onChange={(e) => set('owner_name', e.target.value)} aria-invalid={!!errors.owner_name} aria-describedby={describedBy('owner_name')} />
            {fieldError('owner_name')}
          </div>
          <div className="field">
            <label htmlFor="reg-phone">رقم الموبايل</label>
            <input id="reg-phone" type="tel" inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" autoComplete="tel" maxLength={30} value={values.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={!!errors.phone} aria-describedby={describedBy('phone') ?? 'reg-phone-hint'} />
            {fieldError('phone') ?? (
              <p className="register-note" id="reg-phone-hint">
                هتسجّل دخول بيه.
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="reg-email">الإيميل</label>
            <input id="reg-email" type="text" inputMode="email" dir="ltr" autoCapitalize="off" spellCheck={false} autoComplete="email" maxLength={255} value={values.email} onChange={(e) => set('email', e.target.value)} aria-invalid={!!errors.email} aria-describedby={describedBy('email')} />
            {fieldError('email')}
          </div>
          <div className="field">
            <label htmlFor="reg-password">كلمة السر</label>
            <input id="reg-password" type="password" autoComplete="new-password" maxLength={128} value={values.password} onChange={(e) => set('password', e.target.value)} aria-invalid={!!errors.password} aria-describedby={describedBy('password')} />
            {fieldError('password')}
          </div>
          <div className="field">
            <label htmlFor="reg-confirm">كلمة السر تاني</label>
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
              {busy ? 'بنجهّز شركتك…' : 'سجّل الشركة'}
            </button>
          </div>
        </form>
      )}

      <p className="register-switch">
        عندك حساب؟ <Link href="/login">سجّل دخول</Link>
      </p>
    </div>
  );
}

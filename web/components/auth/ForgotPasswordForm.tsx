'use client';

import { useState, type FormEvent } from 'react';
import { emailError } from '../../lib/validate';

export function ForgotPasswordForm() {
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    const problem = emailError(email, { required: true });
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) return setError('محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى');
      if (!res.ok) return setError('تعذّر إرسال الطلب، حاول مرة أخرى');
      setSent(true); // the same answer whether or not the address is registered
    } catch {
      setError('لا يوجد اتصال بالخادم، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return <p className="notice" role="status">إن كان هذا البريد مسجّلًا لدينا فقد أرسلنا إليه رابط إعادة التعيين. افحص صندوق الوارد (وكذلك الرسائل غير المرغوب فيها). الرابط صالح لفترة محدودة ويُستخدم مرة واحدة.</p>;
  }
  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="forgot-email">البريد الإلكتروني</label>
        <input id="forgot-email" name="email" type="email" autoComplete="email" autoCapitalize="off" spellCheck={false} dir="ltr" maxLength={255} />
      </div>
      <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
        أرسل رابط إعادة التعيين
      </button>
      <p className="error" role="alert">{error}</p>
    </form>
  );
}

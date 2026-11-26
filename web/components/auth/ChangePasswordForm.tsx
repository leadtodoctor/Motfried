'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

const MIN = 8;

export function ChangePasswordForm({ forced }: { forced: boolean }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const currentPassword = String(f.get('current') ?? '');
    const newPassword = String(f.get('next') ?? '');
    if (!currentPassword) return setError('أدخل كلمة المرور الحالية');
    if (newPassword.length < MIN) return setError(`كلمة السر الجديدة يجب أن تتكون من ${MIN} أحرف على الأقل`);
    if (newPassword !== String(f.get('again') ?? '')) return setError('كلمتا السر غير متطابقتين');
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (res.status === 401) return setError('كلمة السر الحالية غير صحيحة');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg = Array.isArray(body?.message) ? body.message.join(' ') : body?.message;
        return setError(typeof msg === 'string' && /differ|phone|short|least/i.test(msg) ? 'اختر كلمة سر مختلفة عن القديمة وألا تكون رقم هاتفك' : 'حدثت مشكلة، حاول مرة أخرى');
      }
      router.replace('/');
      router.refresh();
    } catch {
      setError('لا يوجد اتصال بالخادم، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="pw-current">كلمة السر الحالية</label>
        <input id="pw-current" name="current" type="password" autoComplete="current-password" />
      </div>
      <div className="field">
        <label htmlFor="pw-next">كلمة السر الجديدة</label>
        <input id="pw-next" name="next" type="password" autoComplete="new-password" />
      </div>
      <div className="field">
        <label htmlFor="pw-again">تأكيد كلمة السر الجديدة</label>
        <input id="pw-again" name="again" type="password" autoComplete="new-password" />
      </div>
      <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
        {forced ? 'حفظ وكمّل' : 'حفظ'}
      </button>
      <p className="error" role="alert">{error}</p>
    </form>
  );
}

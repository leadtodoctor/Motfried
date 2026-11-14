'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

const MIN = 8;

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get('next') ?? '');
    if (newPassword.length < MIN) return setError(`كلمة المرور الجديدة يجب أن تتكون من ${MIN} أحرف على الأقل`);
    if (newPassword !== String(f.get('again') ?? '')) return setError('كلمتا المرور غير متطابقتين');
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/auth/reset-password/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword }),
      });
      if (res.ok) return router.replace('/login?reset=done');
      const body = await res.json().catch(() => ({}));
      if (body?.code) return router.replace(`/login?reset_error=${encodeURIComponent(String(body.code))}`);
      if (res.status === 429) return setError('محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى');
      setError('اختر كلمة مرور مختلفة، وألا تكون رقم هاتفك');
    } catch {
      setError('لا يوجد اتصال بالخادم، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="rp-next">كلمة المرور الجديدة</label>
        <input id="rp-next" name="next" type="password" autoComplete="new-password" />
      </div>
      <div className="field">
        <label htmlFor="rp-again">تأكيد كلمة المرور الجديدة</label>
        <input id="rp-again" name="again" type="password" autoComplete="new-password" />
      </div>
      <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
        حفظ
      </button>
      <p className="error" role="alert">{error}</p>
    </form>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { loginErrorMessage, loginIdentifier } from '../../lib/me';
import { safeNext } from '../../lib/redirect';

export function LoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const login = String(form.get('phone') ?? '').trim();
    const password = String(form.get('password') ?? '');
    if (!login || !password) return setError(loginErrorMessage({ status: 0, empty: true }));
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Staff sign in with their phone; an account without one (the platform administrator) with its email.
        body: JSON.stringify({ ...loginIdentifier(login), password }),
      });
      if (!res.ok) return setError(loginErrorMessage({ status: res.status }));
      const body = await res.json().catch(() => ({}));
      router.replace(body?.must_change_password ? '/change-password' : safeNext(next));
      router.refresh();
    } catch {
      setError(loginErrorMessage({ status: 0 }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="login-phone">رقم الهاتف أو البريد الإلكتروني</label>
        <input id="login-phone" name="phone" type="text" autoComplete="username" autoCapitalize="off" spellCheck={false} dir="ltr" />
      </div>
      <div className="field">
        <label htmlFor="login-password">كلمة المرور</label>
        <input id="login-password" name="password" type="password" autoComplete="current-password" />
      </div>
      <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
        دخول
      </button>
      <p className="error" role="alert">{error}</p>
    </form>
  );
}

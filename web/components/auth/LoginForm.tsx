'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { loginErrorMessage, loginIdentifier } from '../../lib/me';
import { safeNext } from '../../lib/redirect';

interface OtpStep { token: string; email: string; minutes: number }

/** The API's own Arabic message when it sent one, else the generic wording. */
async function messageOf(res: Response, fallback: string) {
  const body = await res.json().catch(() => null);
  const m = body && typeof body.message === 'string' && /[؀-ۿ]/.test(body.message) ? body.message : null;
  return m ?? fallback;
}

/**
 * Sign in: phone (or email) and password, then, when the platform asks for it, the six-digit code sent to the account's
 * email. The session cookie is set only after the code.
 */
export function LoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState<OtpStep | null>(null);
  const [code, setCode] = useState('');

  function done(body: { must_change_password?: boolean }) {
    router.replace(body?.must_change_password ? '/change-password' : safeNext(next));
    router.refresh();
  }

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
      if (!res.ok) return setError(res.status === 503 ? await messageOf(res, loginErrorMessage({ status: res.status })) : loginErrorMessage({ status: res.status }));
      const body = await res.json().catch(() => ({}));
      if (body?.otp_required) {
        setOtp({ token: body.otp_token, email: body.email, minutes: body.expires_in_minutes ?? 10 });
        setCode('');
        setInfo('');
        return;
      }
      done(body);
    } catch {
      setError(loginErrorMessage({ status: 0 }));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!otp) return;
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) return setError('الكود 6 أرقام');
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp_token: otp.token, code: digits }),
      });
      if (!res.ok) {
        const msg = await messageOf(res, 'الكود غلط');
        setError(msg);
        // an expired or locked code means starting over
        if (res.status === 401) setOtp(null);
        return;
      }
      done(await res.json().catch(() => ({})));
    } catch {
      setError(loginErrorMessage({ status: 0 }));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!otp) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login/resend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ otp_token: otp.token }) });
      if (!res.ok) {
        setError(await messageOf(res, 'مقدرناش نبعت الكود تاني'));
        if (res.status === 401) setOtp(null);
        return;
      }
      const body = await res.json();
      setOtp({ token: body.otp_token, email: body.email, minutes: body.expires_in_minutes ?? 10 });
      setInfo('بعتنا كود جديد');
    } catch {
      setError(loginErrorMessage({ status: 0 }));
    } finally {
      setBusy(false);
    }
  }

  if (otp) {
    return (
      <form onSubmit={verify} noValidate>
        <p className="hint" style={{ margin: '0 0 12px' }}>
          بعتنا كود من 6 أرقام على <b dir="ltr">{otp.email}</b>. اكتبه هنا (صالح {otp.minutes} دقايق).
        </p>
        <div className="field">
          <label htmlFor="login-code">كود الدخول</label>
          <input
            id="login-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" autoFocus
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ letterSpacing: '0.4em', textAlign: 'center', fontSize: 20 }}
          />
        </div>
        <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy || code.length !== 6}>
          تأكيد ودخول
        </button>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
          <button type="button" onClick={resend} disabled={busy} style={{ background: 'transparent', boxShadow: 'none', padding: 0, color: 'var(--brand-ink)' }}>ابعت الكود تاني</button>
          <button type="button" onClick={() => { setOtp(null); setError(''); }} disabled={busy} style={{ background: 'transparent', boxShadow: 'none', padding: 0, color: 'var(--text-muted)' }}>رجوع</button>
        </div>
        {info && <p className="hint" role="status">{info}</p>}
        <p className="error" role="alert">{error}</p>
      </form>
    );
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

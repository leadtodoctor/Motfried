'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { loginErrorMessage, loginIdentifier } from '../../lib/me';
import { safeNext } from '../../lib/redirect';
import { emailError, phoneError } from '../../lib/validate';
import { MailIcon } from './MailIcon';

interface OtpStep { token: string; email: string; minutes: number }

const LEN = 6;

/**
 * The six code boxes: one digit each, the cursor moves on by itself, Backspace goes back, a pasted code (or the phone's
 * one-time-code suggestion) fills them all. Laid out left to right, the way the code is written in the email.
 */
function OtpBoxes({ value, onChange, onComplete, disabled, invalid }: { value: string; onChange: (v: string) => void; onComplete: (v: string) => void; disabled?: boolean; invalid?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { refs.current[0]?.focus(); }, []);
  const digits = Array.from({ length: LEN }, (_, i) => value[i] ?? '');

  function set(next: string, focus: number) {
    const v = next.replace(/\D/g, '').slice(0, LEN);
    onChange(v);
    refs.current[Math.min(focus, LEN - 1)]?.focus();
    if (v.length === LEN) onComplete(v);
  }
  function type(i: number, raw: string) {
    const d = raw.replace(/\D/g, '');
    if (!d) return;
    // several digits at once: autofill or a fast typist
    if (d.length > 1) return set(value.slice(0, i) + d, i + d.length);
    const arr = digits.slice();
    arr[i] = d;
    set(arr.join('').slice(0, LEN), i + 1);
  }
  function key(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const arr = digits.slice();
      if (arr[i]) { arr[i] = ''; onChange(arr.join('')); return; }
      if (i > 0) { arr[i - 1] = ''; onChange(arr.join('')); refs.current[i - 1]?.focus(); }
    } else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
    else if (e.key === 'ArrowRight' && i < LEN - 1) refs.current[i + 1]?.focus();
  }
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const d = e.clipboardData.getData('text').replace(/\D/g, '');
    if (!d) return;
    e.preventDefault();
    set(d, d.length);
  }

  return (
    <div className={`otp-boxes${invalid ? ' invalid' : ''}`} dir="ltr" role="group" aria-label="رمز الدخول">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          className={d ? 'filled' : undefined}
          value={d}
          onChange={(e) => type(i, e.target.value)}
          onKeyDown={(e) => key(i, e)}
          onPaste={paste}
          onFocus={(e) => e.currentTarget.select()}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={i === 0 ? LEN : 1}
          disabled={disabled}
          aria-label={`الرقم ${i + 1}`}
        />
      ))}
    </div>
  );
}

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
    const loginProblem = login.includes('@') ? emailError(login) : phoneError(login);
    if (loginProblem) return setError(loginProblem);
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

  async function verify(e?: FormEvent<HTMLFormElement>, typed?: string) {
    e?.preventDefault();
    if (!otp || busy) return;
    const digits = (typed ?? code).replace(/\D/g, '');
    if (digits.length !== 6) return setError('الرمز مكوّن من 6 أرقام');
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp_token: otp.token, code: digits }),
      });
      if (!res.ok) {
        const msg = await messageOf(res, 'الرمز غير صحيح');
        setError(msg);
        setCode('');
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
        setError(await messageOf(res, 'تعذّر إرسال الرمز، حاول مرة أخرى'));
        if (res.status === 401) setOtp(null);
        return;
      }
      const body = await res.json();
      setOtp({ token: body.otp_token, email: body.email, minutes: body.expires_in_minutes ?? 10 });
      setInfo('أُرسل رمز جديد إلى بريدك الإلكتروني');
    } catch {
      setError(loginErrorMessage({ status: 0 }));
    } finally {
      setBusy(false);
    }
  }

  if (otp) {
    return (
      <form onSubmit={verify} noValidate>
        <div className="otp-head">
          <MailIcon />
          <b>أدخل رمز الدخول</b>
          <span>أرسلنا رمزًا من 6 أرقام إلى <b dir="ltr">{otp.email}</b></span>
        </div>
        <OtpBoxes value={code} onChange={(v) => { setCode(v); if (error) setError(''); }} onComplete={(v) => verify(undefined, v)} disabled={busy} invalid={!!error} />
        <p className="otp-hint">الرمز صالح {otp.minutes} دقائق. إن لم يصلك فتحقّق من مجلد الرسائل غير المرغوب فيها.</p>
        <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy || code.length !== 6}>
          {busy ? 'جارٍ التحقق…' : 'تأكيد ودخول'}
        </button>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
          <button type="button" onClick={resend} disabled={busy} style={{ background: 'transparent', boxShadow: 'none', padding: 0, color: 'var(--brand-ink)' }}>إعادة إرسال الرمز</button>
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
        <input id="login-phone" name="phone" type="text" autoComplete="username" autoCapitalize="off" spellCheck={false} dir="ltr" maxLength={255} />
      </div>
      <div className="field">
        <label htmlFor="login-password">كلمة المرور</label>
        <input id="login-password" name="password" type="password" autoComplete="current-password" maxLength={128} />
      </div>
      <button type="submit" className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
        دخول
      </button>
      <p className="error" role="alert">{error}</p>
    </form>
  );
}

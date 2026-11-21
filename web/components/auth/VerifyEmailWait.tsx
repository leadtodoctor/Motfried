'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** The screen of an account whose email is not confirmed yet: what to do, a new link, a way out. */
export function VerifyEmailWait({ email }: { email: string }) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');

  async function resend() {
    setState('busy');
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST' });
      const body = await res.json().catch(() => null);
      setState(res.ok && body?.sent ? 'sent' : 'failed');
    } catch {
      setState('failed');
    }
  }
  async function logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="login-card verify-wait">
      <div className="otp-head">
        <span className="otp-icon material-symbols-outlined" aria-hidden="true">mark_email_unread</span>
        <b>أكّد بريدك الإلكتروني أولاً</b>
        <span>أرسلنا رابط التأكيد إلى <b dir="ltr">{email}</b>افتح الرسالة واضغط «تأكيد الإيميل»، وبعدها تفتح لوحة التحكم.</span>
      </div>
      <p className="otp-hint">لم تصلك الرسالة؟ افحص مجلد Spam، أو اطلب رابطاً جديداً.</p>
      <button type="button" className="primary" style={{ width: '100%', justifyContent: 'center' }} onClick={resend} disabled={state === 'busy' || state === 'sent'}>
        {state === 'sent' ? 'أرسلنا رابطاً جديداً ✓' : state === 'busy' ? 'جارٍ الإرسال…' : 'أرسل الرابط مرة أخرى'}
      </button>
      {state === 'failed' ? <p className="error" role="alert" style={{ marginTop: 10 }}>تعذّر الإرسال الآن. حاول بعد قليل.</p> : null}
      <div className="verify-wait-foot">
        <button type="button" className="link-btn" onClick={() => router.refresh()}>أكّدت البريد؟ تحقّق الآن</button>
        <button type="button" className="link-btn" onClick={logout}>تسجيل الخروج</button>
      </div>
    </div>
  );
}

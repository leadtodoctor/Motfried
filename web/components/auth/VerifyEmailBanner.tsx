'use client';

import { useState } from 'react';

/** Until the account's email is confirmed: a line at the top of the dashboard, with "ابعت الرابط تاني". */
export function VerifyEmailBanner({ email }: { email: string }) {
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
  return (
    <span className="verify-bar">
      <span>أكّد بريدك الإلكتروني: أرسلنا رابط التأكيد إلى <b dir="ltr">{email}</b>.</span>
      {state === 'sent' ? (
        <span>أُرسل رابط جديد ✓</span>
      ) : (
        <button type="button" className="btn" onClick={resend} disabled={state === 'busy'}>
          {state === 'failed' ? 'تعذّر الإرسال، حاول مرة أخرى' : state === 'busy' ? '…' : 'إعادة إرسال الرابط'}
        </button>
      )}
    </span>
  );
}

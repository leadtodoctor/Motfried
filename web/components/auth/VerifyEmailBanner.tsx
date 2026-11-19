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
      <span>أكّد إيميلك: بعتنالك رابط تأكيد على <b dir="ltr">{email}</b>.</span>
      {state === 'sent' ? (
        <span>اتبعت رابط جديد ✓</span>
      ) : (
        <button type="button" className="btn" onClick={resend} disabled={state === 'busy'}>
          {state === 'failed' ? 'مقدرناش نبعته - حاول تاني' : state === 'busy' ? '…' : 'ابعت الرابط تاني'}
        </button>
      )}
    </span>
  );
}

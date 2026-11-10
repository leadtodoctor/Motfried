'use client';

import { useRef, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';

/** The public registration form (/dr/:slug): name, phone, WhatsApp, note. POST /api/dr/:slug/lead; a hidden field traps bots. */
export function PublicLeadForm({ slug }: { slug: string }) {
  const opened = useRef(Date.now());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null); setFields({});
    try {
      await apiRequest(`/dr/${encodeURIComponent(slug)}/lead`, {
        method: 'POST',
        body: { name: f.get('name'), phone: f.get('phone'), whatsapp: f.get('whatsapp') || undefined, note: f.get('note') || undefined, website: f.get('website'), openedAt: opened.current },
      });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.details && typeof err.details === 'object') setFields((err.details as { fields?: Record<string, string> }).fields ?? {});
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally { setBusy(false); }
  }

  if (done) return <p role="status" style={{ color: 'var(--good)', fontWeight: 600 }}>وصلتنا بياناتك. سنتواصل معك قريبًا بإذن الله.</p>;
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
      <label className="hint">الاسم<input name="name" required autoComplete="name" />{fields.name && <small style={{ color: 'var(--critical)' }}>{fields.name}</small>}</label>
      <label className="hint">رقم الهاتف<input name="phone" type="tel" dir="ltr" required autoComplete="tel" />{fields.phone && <small style={{ color: 'var(--critical)' }}>{fields.phone}</small>}</label>
      <label className="hint">واتساب (إذا مختلف)<input name="whatsapp" type="tel" dir="ltr" /></label>
      <label className="hint">ملاحظة<textarea name="note" rows={3} /></label>
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, opacity: 0 }} />
      {error && <p role="alert" style={{ color: 'var(--critical)', margin: 0 }}>{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? 'جارٍ الإرسال…' : 'سجّل'}</button>
    </form>
  );
}

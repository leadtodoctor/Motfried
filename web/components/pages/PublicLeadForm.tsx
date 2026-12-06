'use client';

import { useRef, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { nameError, phoneError, textError } from '../../lib/validate';

/**
 * The public registration form: a doctor's (/dr/:slug, with a note) or a campaign's (/f/:slug: name, phone, WhatsApp).
 * POST /api/<base>/:slug/lead; a hidden field traps bots.
 */
export function PublicLeadForm({ slug, base = 'dr', withNote = true, path, services = [], serviceId = null }: {
  slug: string; base?: 'dr' | 'f'; withNote?: boolean;
  /** The API address to post to, already encoded (a readable campaign link). */ path?: string;
  /** The company's services the visitor picks from (a campaign's form), the campaign's own one first chosen. */
  services?: { id: number; name: string }[]; serviceId?: number | null;
}) {
  const opened = useRef(Date.now());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const val = (k: string) => String(f.get(k) ?? '');
    const local: Record<string, string> = {};
    const put = (k: string, m: string | null) => { if (m) local[k] = m; };
    put('name', nameError(val('name'), { required: true, label: 'الاسم' }));
    put('phone', phoneError(val('phone'), { required: true }));
    put('whatsapp', phoneError(val('whatsapp'), { label: 'رقم الواتساب' }));
    put('note', textError(val('note'), { label: 'الملاحظة', max: 1000 }));
    if (services.length && !val('service')) local.service = 'اختر الخدمة';
    if (Object.keys(local).length) { setFields(local); setError(null); return; }
    setBusy(true); setError(null); setFields({});
    try {
      await apiRequest(path ?? `/${base}/${encodeURIComponent(slug)}/lead`, {
        method: 'POST',
        body: { name: f.get('name'), service: services.length ? Number(val('service')) : undefined, phone: f.get('phone'), whatsapp: f.get('whatsapp') || undefined, note: f.get('note') || undefined, website: f.get('website'), openedAt: opened.current },
      });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.details && typeof err.details === 'object') setFields((err.details as { fields?: Record<string, string> }).fields ?? {});
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally { setBusy(false); }
  }

  if (done) return <p role="status" style={{ color: 'var(--good)', fontWeight: 600 }}>وصلتنا بياناتك. سنتواصل معك قريبًا بإذن الله.</p>;
  return (
    <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
      <label className="hint">الاسم<input name="name" required autoComplete="name" maxLength={100} aria-invalid={fields.name ? true : undefined} />{fields.name && <span className="field-error" role="alert">{fields.name}</span>}</label>
      {services.length > 0 && (
        <div className="hint" style={{ display: 'grid', gap: 6 }}>
          <span id="plf-service-l">الخدمة</span>
          <Select name="service" defaultValue={services.some((s) => s.id === serviceId) ? String(serviceId) : ''} aria-labelledby="plf-service-l" aria-invalid={fields.service ? true : undefined} style={{ width: "100%" }}>
            <option value="">اختر الخدمة</option>
            {services.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </Select>
          {fields.service && <span className="field-error" role="alert">{fields.service}</span>}
        </div>
      )}
      <label className="hint">رقم الهاتف<input name="phone" type="tel" inputMode="tel" dir="ltr" required autoComplete="tel" maxLength={20} placeholder="01xxxxxxxxx" aria-invalid={fields.phone ? true : undefined} />{fields.phone && <span className="field-error" role="alert">{fields.phone}</span>}</label>
      <label className="hint">رقم الواتساب (إن كان مختلفًا)<input name="whatsapp" type="tel" inputMode="tel" dir="ltr" maxLength={20} aria-invalid={fields.whatsapp ? true : undefined} />{fields.whatsapp && <span className="field-error" role="alert">{fields.whatsapp}</span>}</label>
      {withNote && <label className="hint">ملاحظة<textarea name="note" rows={3} maxLength={1000} />{fields.note && <span className="field-error" role="alert">{fields.note}</span>}</label>}
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', border: 0, opacity: 0 }} />
      {error && <p role="alert" style={{ color: 'var(--critical)', margin: 0 }}>{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? 'جارٍ الإرسال…' : 'سجّل'}</button>
    </form>
  );
}

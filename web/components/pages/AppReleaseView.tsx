'use client';

import { useState } from 'react';
import { ApiError, errorMessage } from '../../lib/http';

interface Current { versionCode: number; versionName: string; notes: string | null }

/** إصدار التطبيق: publish the Android build every company's phones update from (POST /api/app-release). */
export function AppReleaseView({ initial }: { initial: Current | null }) {
  const [current, setCurrent] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  async function publish(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = new FormData(e.currentTarget);
    if (!(body.get('file') as File)?.size) { setMsg({ text: 'اختر ملف الـAPK', bad: true }); return; }
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/app-release', { method: 'POST', body, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, json));
      const r = await fetch('/api/app-release', { cache: 'no-store' }).then((x) => x.json());
      setCurrent(r.current);
      setMsg({ text: 'نُشر الإصدار' });
    } catch (err) { setMsg({ text: err instanceof Error ? err.message : 'حدث خطأ', bad: true }); } finally { setBusy(false); }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 640 }}>
      <section className="card" style={{ padding: 16 }}>
        <h3>الإصدار المنشور</h3>
        {current ? <p style={{ margin: 0 }}>{current.versionName} <span className="hint" dir="ltr">(code {current.versionCode})</span>{current.notes && <><br /><span className="hint">{current.notes}</span></>}</p> : <p className="hint">لا يوجد إصدار منشور.</p>}
      </section>
      <form className="card" style={{ padding: 16, display: 'grid', gap: 10 }} onSubmit={publish}>
        <h3 style={{ margin: 0 }}>نشر إصدار جديد</h3>
        <input type="file" name="file" accept=".apk" />
        <textarea name="notes" rows={3} placeholder="ملاحظات الإصدار (اختياري)" maxLength={500} />
        <label className="hint"><input type="checkbox" name="force" value="true" /> انشر حتى إذا الرقم غير أكبر من المنشور</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'جارٍ الرفع…' : 'نشر'}</button>
          {msg && <span role="status" style={{ color: msg.bad ? 'var(--critical)' : 'var(--good)' }}>{msg.text}</span>}
        </div>
      </form>
    </div>
  );
}

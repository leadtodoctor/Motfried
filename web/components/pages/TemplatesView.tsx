'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';

interface Tpl { key: string; label: string; body: string; shippedBody: string; custom: boolean }
interface Data { templates: Tpl[]; placeholders: { key?: string; label?: string; example?: string }[] | Record<string, string> }

/** نصوص الرسائل: the company's own wording for each message, with the shipped text to fall back to (GET/PUT/DELETE /api/templates). */
export function TemplatesView({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ key: string; text: string; bad?: boolean } | null>(null);

  const load = () => apiRequest<Data>('/templates').then((d) => { setData(d); setDrafts(Object.fromEntries(d.templates.map((t) => [t.key, t.body]))); }).catch((e) => setMsg({ key: '', text: e.message, bad: true }));
  useEffect(() => { load(); }, []);

  async function save(t: Tpl) {
    try { await apiRequest(`/templates/${t.key}`, { method: 'PUT', body: { body: drafts[t.key] } }); setMsg({ key: t.key, text: 'حُفظ' }); await load(); }
    catch (e) { setMsg({ key: t.key, text: e instanceof Error ? e.message : 'حدث خطأ', bad: true }); }
  }
  async function reset(t: Tpl) {
    try { await apiRequest(`/templates/${t.key}`, { method: 'DELETE' }); setMsg({ key: t.key, text: 'رجع للنص الأصلي' }); await load(); }
    catch (e) { setMsg({ key: t.key, text: e instanceof Error ? e.message : 'حدث خطأ', bad: true }); }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {msg && !msg.key && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{msg.text}</p>}
      {data && (
        <div className="card" role="note" style={{ padding: 14, display: 'grid', gap: 6, background: 'var(--surface-2, transparent)' }}>
          <strong>النصوص دي أمثلة جاهزة، استخدامها اختياري</strong>
          <span className="hint" style={{ margin: 0 }}>
            تقدر تسيب أي نص زي ما هو، أو تعدّله بأسلوب شركتك، أو تتجاهله خالص. الكلمات اللي بين أقواس زي {'{{lead_name}}'} بتتملي لوحدها ببيانات العميل وقت النسخ، وكلها اختيارية: احذف اللي مش محتاجه أو حطّها في المكان اللي يناسبك.
          </span>
        </div>
      )}
      {data?.templates.map((t) => (
        <section key={t.key} className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
          <div className="section-head" style={{ margin: 0 }}>
            <h3>{t.label}</h3>
            {t.custom ? <span className="badge">معدّل</span> : <span className="badge" title="نص مقترح: استخدمه أو عدّله أو سيبه">نص مثال</span>}
          </div>
          <textarea rows={4} value={drafts[t.key] ?? ''} disabled={!canEdit} onChange={(e) => setDrafts({ ...drafts, [t.key]: e.target.value })} />
          {canEdit && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" className="primary" disabled={drafts[t.key] === t.body} onClick={() => save(t)}>حفظ</button>
              {t.custom && <button type="button" onClick={() => reset(t)}>رجّع النص الأصلي</button>}
              {msg?.key === t.key && <span className="hint" role="status" style={{ color: msg.bad ? 'var(--critical)' : 'var(--good)' }}>{msg.text}</span>}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

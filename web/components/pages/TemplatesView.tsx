'use client';

import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/http';

interface Tpl { key: string; label: string; body: string; shippedBody: string; custom: boolean }
interface Placeholder { key: string; help?: string }
interface Data { templates: Tpl[]; placeholders: Placeholder[] | Record<string, string> }

/** The server sends [{key, help}]; an older one sent {key: help}. */
const placeholderItems = (p: Data['placeholders'] | undefined): Placeholder[] =>
  !p ? [] : Array.isArray(p) ? p.filter((x) => x?.key) : Object.entries(p).map(([key, help]) => ({ key, help }));

/** نصوص الرسائل: the company's own wording for each message, with the shipped text to fall back to (GET/PUT/DELETE /api/templates). */
export function TemplatesView({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ key: string; text: string; bad?: boolean } | null>(null);
  // the message the admin last typed in, so a click on a variable lands where their cursor was
  const boxes = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const [active, setActive] = useState<string | null>(null);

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

  /** A click on a variable puts it at the cursor of the message last edited (a drag puts it where it is dropped, natively). */
  function insert(token: string) {
    const key = active ?? data?.templates[0]?.key;
    const box = key ? boxes.current[key] : null;
    if (!key || !box) return;
    const cur = drafts[key] ?? '';
    const start = box.selectionStart ?? cur.length;
    const end = box.selectionEnd ?? start;
    setDrafts({ ...drafts, [key]: cur.slice(0, start) + token + cur.slice(end) });
    requestAnimationFrame(() => { box.focus(); box.setSelectionRange(start + token.length, start + token.length); });
  }

  const vars = placeholderItems(data?.placeholders);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {msg && !msg.key && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{msg.text}</p>}
      {data && (
        <div className="card" style={{ padding: 14, display: 'grid', gap: 10, position: 'sticky', top: 0, zIndex: 5, background: 'var(--surface-1)' }}>
          <div role="note" style={{ display: 'grid', gap: 4 }}>
            <strong>النصوص دي أمثلة جاهزة، استخدامها اختياري</strong>
            <span className="hint" style={{ margin: 0 }}>
              تقدر تسيب أي نص زي ما هو، أو تعدّله بأسلوب شركتك، أو تتجاهله خالص. والمتغيرات كمان اختيارية: احذف اللي مش محتاجه، وزوّد اللي عايزه.
            </span>
          </div>
          {vars.length > 0 && (
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="hint" style={{ margin: 0 }}>
                {canEdit
                  ? 'المتغيرات المتاحة: اسحب أي متغير وحطّه في الرسالة اللي تختارها، أو اضغط عليه يتحط مكان المؤشر في آخر رسالة كنت بتكتب فيها. بيتملي لوحده ببيانات العميل وقت النسخ.'
                  : 'المتغيرات المتاحة: بتتملي لوحدها ببيانات العميل وقت النسخ.'}
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {vars.map((v) => {
                  const token = `{{${v.key}}}`;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      draggable={canEdit}
                      disabled={!canEdit}
                      title={`${v.help ?? v.key} — ${token}`}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', token); e.dataTransfer.effectAllowed = 'copy'; }}
                      onClick={() => insert(token)}
                      style={{ cursor: canEdit ? 'grab' : 'default', borderRadius: 99, padding: '4px 10px', fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}
                    >
                      <span>{v.help ?? v.key}</span>
                      <code dir="ltr" style={{ fontSize: 11, opacity: 0.7 }}>{token}</code>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      {data?.templates.map((t) => (
        <section key={t.key} className="card" style={{ padding: 16, display: 'grid', gap: 10, outline: active === t.key && canEdit ? '2px solid var(--accent)' : undefined }}>
          <div className="section-head" style={{ margin: 0 }}>
            <h3>{t.label}</h3>
            {t.custom ? <span className="badge">معدّل</span> : <span className="badge" title="نص مقترح: استخدمه أو عدّله أو سيبه">نص مثال</span>}
          </div>
          <textarea
            ref={(el) => { boxes.current[t.key] = el; }}
            rows={4}
            value={drafts[t.key] ?? ''}
            disabled={!canEdit}
            onFocus={() => setActive(t.key)}
            onDragEnter={() => setActive(t.key)}
            onChange={(e) => setDrafts({ ...drafts, [t.key]: e.target.value })}
          />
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

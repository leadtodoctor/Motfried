'use client';

import { clinicLink } from '../../lib/clinic-link';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import { DEFAULT_SYNC, formatDateTime, syncLabel, validSync } from '../../lib/sheet-sync';
import { SyncInterval } from '../ui/SyncInterval';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';

interface Message { id: number; title: string; body: string }
interface Sheet { id: number; label: string; sheetUrl: string; intervalMinutes: number; enabled: boolean; nextPollAt: string | null; lastPolledAt: string | null; lastStatus: string | null; lastMessage: string | null; totalAdded: number; lastAdded: number }
interface Portal { slug: string; url: string; enabled: boolean; lastSeenAt: string | null }
interface Step { key: string; label: string; required: boolean; done: boolean; detail: string; warn?: string | null }

const errText = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ');

function Msg({ m }: { m: { text: string; bad?: boolean } | null }) {
  return m ? <span className="hint" role="status" style={{ color: m.bad ? 'var(--critical)' : 'var(--good)' }}>{m.text}</span> : null;
}

/** One linked Google Sheet: when it is checked next, how often (editable), and the buttons to check now, pause or unlink. */
function SheetRow({ s, run }: { s: Sheet; run: (fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [minutes, setMinutes] = useState(s.intervalMinutes);
  useEffect(() => setMinutes(s.intervalMinutes), [s.intervalMinutes]);
  const changed = minutes !== s.intervalMinutes;
  return (
    <div className="sheet-row">
      <div className="sheet-row-head">
        <b>{s.label}</b>
        <span className="badge" style={{ color: s.enabled ? 'var(--good)' : 'var(--text-muted)' }}>{s.enabled ? 'شغال' : 'موقوف'}</span>
        <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => run(() => apiRequest(`/sheets/${s.id}/poll`, { method: 'POST', body: {} }), 'فُحص')}>افحص الآن</button>
          <button type="button" onClick={() => run(() => apiRequest(`/sheets/${s.id}`, { method: 'PATCH', body: { enabled: !s.enabled } }), s.enabled ? 'أُوقف' : 'فُعِّل')}>{s.enabled ? 'إيقاف' : 'تشغيل'}</button>
          <button type="button" onClick={() => window.confirm('فصل الجدول؟') && run(() => apiRequest(`/sheets/${s.id}`, { method: 'DELETE' }), 'تم الفصل')}>فصل</button>
        </span>
      </div>
      <div className="sheet-row-meta">
        <span>دخل {s.totalAdded} عميل (آخر مرة {s.lastAdded})</span>
        <span>آخر فحص {formatDateTime(s.lastPolledAt)}</span>
        {s.enabled && <span>الفحص الجاي {formatDateTime(s.nextPollAt)}</span>}
      </div>
      {s.lastStatus === 'error' && <span style={{ color: 'var(--critical)', fontSize: 13 }}>{s.lastMessage}</span>}
      <div className="sheet-row-edit">
        <span className="hint">بيفحص الشيت</span>
        <SyncInterval value={minutes} onChange={setMinutes} />
        {changed && <button type="button" className="primary" disabled={!validSync(minutes)} onClick={() => run(() => apiRequest(`/sheets/${s.id}`, { method: 'PATCH', body: { intervalMinutes: minutes } }), `هيفحص الشيت ${syncLabel(minutes)}`)}>حفظ المدة</button>}
      </div>
    </div>
  );
}

/** Everything about one doctor/clinic in one place: the setup checklist, ready messages, linked Google Sheets, and the clinic's own page. */
export function DoctorDetailView({ id, features }: { id: number; features: { unit_portal: boolean } }) {
  const t = useTerms();
  const [steps, setSteps] = useState<Step[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [portal, setPortal] = useState<Portal | null | undefined>(undefined);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, m, s] = await Promise.all([
        apiRequest<{ steps: Step[] }>(`/doctors/${id}/onboarding`),
        apiRequest<{ messages: Message[] }>(`/doctors/${id}/messages`),
        apiRequest<Sheet[]>(`/doctors/${id}/sheets`),
      ]);
      setSteps(o.steps); setMessages(m.messages); setSheets(s);
      if (features.unit_portal) setPortal((await apiRequest<{ portal: Portal | null }>(`/doctors/${id}/portal`)).portal);
      else setPortal(null);
    } catch (e) { setNote({ text: errText(e), bad: true }); }
  }, [id, features.unit_portal]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setNote({ text: ok }); await load(); } catch (e) { setNote({ text: errText(e), bad: true }); }
  };

  // ---- messages
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  // ---- sheets
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [detected, setDetected] = useState<{ headers: string[]; guess: Record<string, string> } | null>(null);
  const [minutes, setMinutes] = useState(DEFAULT_SYNC);
  // ---- portal
  const [password, setPassword] = useState('');

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {note && <p role="status" style={{ margin: 0, color: note.bad ? 'var(--critical)' : 'var(--good)' }}>{note.text}</p>}

      <section className="card" style={{ padding: 16 }}>
        <h3>مراحل التجهيز</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {steps.map((s) => (
            <span key={s.key} className="badge" title={s.detail} style={{ color: s.done ? 'var(--good)' : s.required ? 'var(--critical)' : 'var(--warning)' }}>{s.done ? '✓' : '○'} {s.label}{s.warn ? ` — ${s.warn}` : ''}</span>
          ))}
        </div>
      </section>

      <section className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0 }}>الرسائل الجاهزة</h3>
        {messages.map((m) => (
          <div key={m.id} style={{ borderBottom: '1px solid var(--gridline)', paddingBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{m.title}</b>
              <button type="button" onClick={() => window.confirm('تحذف الرسالة؟') && run(() => apiRequest(`/doctor-messages/${m.id}`, { method: 'DELETE' }), 'حُذفت')}>حذف</button></div>
            <p className="hint" style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.body}</p>
          </div>
        ))}
        {messages.length === 0 && <p className="hint">لا يوجد رسائل بعد.</p>}
        <input placeholder="عنوان الرسالة" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea rows={3} placeholder="نص الرسالة" value={body} onChange={(e) => setBody(e.target.value)} />
        <div><button type="button" className="primary" disabled={!title.trim() || !body.trim()} onClick={() => run(async () => { await apiRequest(`/doctors/${id}/messages`, { method: 'POST', body: { title, body } }); setTitle(''); setBody(''); }, 'أُضيفت')}>إضافة رسالة</button></div>
      </section>

      <section className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0 }}>شيتات Google</h3>
        {sheets.map((s) => <SheetRow key={s.id} s={s} run={run} />)}
        {sheets.length === 0 && <p className="hint">لا يوجد شيت مربوط.</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input style={{ flex: 1, minWidth: 220 }} dir="ltr" placeholder="رابط Google Sheet" value={url} onChange={(e) => { setUrl(e.target.value); setDetected(null); }} />
          <input placeholder="اسم الشيت" value={label} onChange={(e) => setLabel(e.target.value)} />
          {!detected ? (
            <button type="button" disabled={!url.trim()} onClick={async () => { try { setDetected(await apiRequest(`/sheet-headers`, { method: 'POST', body: { sheetUrl: url } })); setNote(null); } catch (e) { setNote({ text: errText(e), bad: true }); } }}>قراءة الأعمدة</button>
          ) : (
            <button type="button" className="primary" disabled={!label.trim() || !detected.guess.phone || !validSync(minutes)} onClick={() => run(async () => { await apiRequest(`/doctors/${id}/sheets`, { method: 'POST', body: { sheetUrl: url, label, columns: detected.guess, intervalMinutes: minutes } }); setUrl(''); setLabel(''); setDetected(null); }, 'اتربط الشيت')}>ربط الشيت</button>
          )}
        </div>
        {detected && (
          <div className="sheet-row-edit">
            <span className="hint">عمود الجوال: <b>{detected.guess.phone || 'غير موجود'}</b> · الاسم: <b>{detected.guess.name || '—'}</b></span>
            <span className="hint">يفحص الشيت</span>
            <SyncInterval value={minutes} onChange={setMinutes} />
          </div>
        )}
      </section>

      {features.unit_portal && portal !== undefined && (
        <section className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
          <h3 style={{ margin: 0 }}>صفحة {withAl(t.place)}</h3>
          {portal && <p dir="ltr" style={{ margin: 0, textAlign: 'start' }}><a href={clinicLink(portal.slug)} target="_blank" rel="noreferrer">{clinicLink(portal.slug)}</a> <span className="hint">({portal.enabled ? 'شغالة' : 'موقوفة'} · آخر دخول {formatDate(portal.lastSeenAt)})</span></p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input type="password" autoComplete="new-password" placeholder={portal ? 'باسورد جديد (اختياري)' : `باسورد ${withAl(t.place)}`} value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="primary" disabled={!portal && !password} onClick={() => run(async () => { await apiRequest(`/doctors/${id}/portal`, { method: 'PUT', body: password ? { password } : {} }); setPassword(''); }, portal ? 'اتحدّث' : 'أُنشئ الرابط')}>{portal ? 'تحديث' : 'إنشاء الرابط'}</button>
            {portal && <button type="button" onClick={() => run(() => apiRequest(`/doctors/${id}/portal`, { method: 'PUT', body: { enabled: !portal.enabled } }), portal.enabled ? 'أُوقف' : 'فُعِّل')}>{portal.enabled ? 'إيقاف' : 'تشغيل'}</button>}
            {portal && <button type="button" onClick={() => window.confirm('سيتوقف الرابط القديم عن العمل. هل تريد المتابعة؟') && run(() => apiRequest(`/doctors/${id}/portal/rotate`, { method: 'POST', body: {} }), 'اتغيّر الرابط')}>رابط جديد</button>}
          </div>
        </section>
      )}
    </div>
  );
}

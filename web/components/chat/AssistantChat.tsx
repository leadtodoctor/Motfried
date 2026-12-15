'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';

interface ActionSummary { title: string; rows: { label: string; value: string }[]; warnings: string[] }
interface AssistantAction { id: number; kind: string; status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'expired'; summary: ActionSummary; result: string | null }
interface AssistantMessage { id: number; role: 'user' | 'assistant'; body: string; at: string; file?: { name: string; rows: number } | null; link?: string | null; actions: AssistantAction[] }
interface Attached { fileId: string; name: string; rows: number }

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
const clock = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(iso));
const STATUS: Record<AssistantAction['status'], string> = { pending: '', running: 'جارٍ التنفيذ…', done: 'تم التنفيذ', failed: 'لم يُنفَّذ', cancelled: 'أُلغي', expired: 'انتهت صلاحيته' };
const SUGGESTIONS = ['تقرير اليوم', 'أنشئ حملة جديدة', 'كيف أضيف موظف Call Center؟'];

/** **bold** only: the assistant's answers are plain text with line breaks and an occasional emphasis. */
function Rich({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*\n]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>))}</>;
}

/** The button under a result, by the page it opens. */
function linkLabel(link: string) {
  if (link.startsWith('/campaigns')) return 'افتح الحملة';
  if (link.startsWith('/leads/')) return 'افتح العميل';
  return 'افتح الصفحة';
}

/** A file to the API as multipart (apiRequest sends JSON only). */
async function uploadFile(file: File): Promise<Attached> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch('/api/assistant/files', { method: 'POST', body: form, cache: 'no-store' });
  } catch {
    throw new ApiError(0, errorMessage(0, null));
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, body));
  return body as Attached;
}

/**
 * «المساعد الذكي»: the member's conversation with the assistant inside the chat window. What it prepares shows as a card
 * with «تأكيد» and «إلغاء»; nothing in the company changes until the member presses «تأكيد» here.
 */
export function AssistantChat({ onBack }: { onBack?: () => void }) {
  const [messages, setMessages] = useState<AssistantMessage[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attached, setAttached] = useState<Attached | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyAction, setBusyAction] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiRequest<{ enabled: boolean; messages: AssistantMessage[] }>('/assistant')
      .then((r) => { setEnabled(r.enabled); setMessages(r.messages); })
      .catch((e) => { setError(errText(e)); setMessages([]); });
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages?.length, sending]);

  async function send(raw?: string) {
    const body = (raw ?? text).trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    const temp: AssistantMessage = { id: -Date.now(), role: 'user', body, at: new Date().toISOString(), file: attached ? { name: attached.name, rows: attached.rows } : null, actions: [] };
    setMessages((cur) => [...(cur ?? []), temp]);
    setText('');
    try {
      const r = await apiRequest<{ messages: AssistantMessage[] }>('/assistant/messages', { method: 'POST', body: { body, fileId: attached?.fileId } });
      setMessages((cur) => [...(cur ?? []).filter((m) => m.id !== temp.id), ...r.messages]);
      setAttached(null);
    } catch (e) {
      setMessages((cur) => (cur ?? []).filter((m) => m.id !== temp.id));
      setText(body);
      setError(errText(e));
    } finally {
      setSending(false);
    }
  }

  async function attach(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      setAttached(await uploadFile(file));
    } catch (e) {
      setError(errText(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const patchAction = (a: Partial<AssistantAction> & { id: number }) =>
    setMessages((cur) => (cur ?? []).map((m) => ({ ...m, actions: m.actions.map((x) => (x.id === a.id ? { ...x, ...a } : x)) })));

  const [secrets, setSecrets] = useState<Record<number, string[]>>({});

  async function decide(id: number, how: 'confirm' | 'cancel') {
    setBusyAction(id);
    setError(null);
    if (how === 'confirm') patchAction({ id, status: 'running' });
    try {
      const r = await apiRequest<{ action: AssistantAction; messages?: AssistantMessage[]; secret?: string[] }>(`/assistant/actions/${id}/${how}`, { method: 'POST', body: {} });
      patchAction(r.action);
      if (r.secret?.length) setSecrets((cur) => ({ ...cur, [id]: r.secret! }));
      if (r.messages?.length) setMessages((cur) => [...(cur ?? []), ...r.messages!]);
    } catch (e) {
      setError(errText(e));
      const r = await apiRequest<{ messages: AssistantMessage[] }>('/assistant').catch(() => null);
      if (r) setMessages(r.messages);
    } finally {
      setBusyAction(null);
    }
  }

  async function clear() {
    if (!messages?.length || !window.confirm('بدء محادثة جديدة مع المساعد؟ ستُحذف الرسائل السابقة.')) return;
    try {
      await apiRequest('/assistant', { method: 'DELETE' });
      setMessages([]);
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <div className="chat-conv assistant">
      <div className="chat-conv-head">
        {onBack && <button type="button" className="chat-back" onClick={onBack} aria-label="رجوع">→</button>}
        <span className="chat-avatar assistant" aria-hidden="true"><span className="material-symbols-outlined">smart_toy</span></span>
        <div>
          <b>المساعد الذكي</b>
          <span>يجيب ويجهّز المهام، وأنت تؤكدها</span>
        </div>
        {!!messages?.length && <button type="button" className="assistant-clear" onClick={clear} title="محادثة جديدة" aria-label="محادثة جديدة"><span className="material-symbols-outlined">edit_square</span></button>}
      </div>
      <div className="chat-msgs">
        {messages === null && <p className="hint chat-pad">جاري التحميل…</p>}
        {!enabled && <p className="hint chat-pad">المساعد الذكي غير مفعّل بعد. تواصل مع الدعم الفني.</p>}
        {enabled && messages?.length === 0 && (
          <div className="assistant-hello">
            <p>أهلًا، أنا المساعد الذكي. أقدر أجيب لك أرقام وتقارير من النظام، وأشرح لك خطوات أي صفحة، وأجهّز لك مهام مثل إنشاء حملة وأنت تؤكدها.</p>
            <div className="assistant-suggest">
              {SUGGESTIONS.map((s) => <button type="button" key={s} onClick={() => send(s)}>{s}</button>)}
            </div>
          </div>
        )}
        {messages?.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role === 'user' ? 'mine' : 'theirs'}`}>
            {m.role === 'assistant' && <span className="chat-who">المساعد الذكي</span>}
            {m.file && <span className="assistant-file"><span className="material-symbols-outlined">description</span>{m.file.name} · {m.file.rows} صف</span>}
            <p><Rich text={m.body} /></p>
            {m.link && <Link href={m.link} className="assistant-link">{linkLabel(m.link)}</Link>}
            {m.actions.map((a) => (
              <div key={a.id} className={`assistant-card ${a.status}`}>
                <b>{a.summary?.title}</b>
                <dl>{a.summary?.rows.map((r) => <Fragment key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></Fragment>)}</dl>
                {a.summary?.warnings.map((w) => <p key={w} className="assistant-warn">{w}</p>)}
                {secrets[a.id] && (
                  <div className="assistant-secret">
                    {secrets[a.id].map((x) => <code key={x}>{x}</code>)}
                    <small>انسخها الآن؛ لن تظهر مرة أخرى هنا.</small>
                  </div>
                )}
                {a.status === 'pending' ? (
                  <div className="assistant-card-actions">
                    <button type="button" className="primary" disabled={busyAction !== null} onClick={() => decide(a.id, 'confirm')}>تأكيد</button>
                    <button type="button" disabled={busyAction !== null} onClick={() => decide(a.id, 'cancel')}>إلغاء</button>
                  </div>
                ) : (
                  <span className="assistant-status">{STATUS[a.status]}</span>
                )}
              </div>
            ))}
            <time>{clock(m.at)}</time>
          </div>
        ))}
        {sending && <div className="chat-msg theirs assistant-typing"><span className="chat-who">المساعد الذكي</span><p>يكتب…</p></div>}
        <div ref={endRef} />
      </div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input ref={fileRef} type="file" hidden accept=".xlsx,.xls,.csv" onChange={(e) => attach(e.target.files?.[0])} />
        <button type="button" className="assistant-attach" onClick={() => fileRef.current?.click()} disabled={!enabled || uploading} title="إرفاق ملف Excel أو CSV" aria-label="إرفاق ملف">
          <span className="material-symbols-outlined">{uploading ? 'hourglass_top' : 'attach_file'}</span>
        </button>
        <div className="assistant-compose">
          {attached && (
            <span className="assistant-file">
              <span className="material-symbols-outlined">description</span>{attached.name} · {attached.rows} صف
              <button type="button" onClick={() => setAttached(null)} aria-label="إزالة الملف">×</button>
            </span>
          )}
          <textarea
            value={text} onChange={(e) => setText(e.target.value)} placeholder="اسأل المساعد…" rows={1} maxLength={2000} disabled={!enabled}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          />
        </div>
        <button type="submit" className="primary" disabled={!enabled || !text.trim() || sending}>{sending ? '…' : 'إرسال'}</button>
      </form>
    </div>
  );
}

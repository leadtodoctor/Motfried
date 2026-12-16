'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { downloadFile } from '../../lib/download';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { Markdown } from './Markdown';

interface ActionSummary { title: string; rows: { label: string; value: string }[]; warnings: string[] }
interface AssistantAction { id: number; kind: string; status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'expired'; summary: ActionSummary; result: string | null }
interface AssistantMessage { id: number; role: 'user' | 'assistant'; body: string; at: string; file?: { name: string; rows: number } | null; link?: string | null; actions: AssistantAction[]; files?: { id: string; name: string }[] }
interface Attached { fileId: string; name: string; rows: number }

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
const clock = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(iso));
const STATUS: Record<AssistantAction['status'], string> = { pending: '', running: 'جارٍ التنفيذ…', done: 'تم التنفيذ', failed: 'لم يُنفَّذ', cancelled: 'أُلغي', expired: 'انتهت صلاحيته' };
const SUGGESTIONS = ['تقرير اليوم', 'أنشئ حملة جديدة', 'كيف أضيف موظف Call Center؟'];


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

interface AssistantThread { id: number; title: string; updatedAt: string; busy: boolean; working: boolean }
/** The conversation on screen: one of the member's (its id), or a new one not sent yet (a negative stand-in). */
type Key = number;
let drafts = 0;
const newDraft = (): Key => -++drafts;
const isDraft = (k: Key) => k < 0;

const when = (iso: string) => {
  const d = new Date(iso);
  const day = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(x);
  return day(d) === day(new Date()) ? clock(iso) : new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(d);
};

/**
 * «المساعد الذكي»: the member's conversations with the assistant inside the chat window. Each request can live in its
 * own conversation, with its own history, and several can be answering at once. What it prepares shows as a card with
 * «تأكيد» and «إلغاء»; nothing in the company changes until the member presses «تأكيد» here.
 */
export function AssistantChat({ onBack }: { onBack?: () => void }) {
  const [threads, setThreads] = useState<AssistantThread[] | null>(null);
  const [current, setCurrent] = useState<Key>(() => newDraft());
  const [listOpen, setListOpen] = useState(false);
  const [byThread, setByThread] = useState<Record<string, AssistantMessage[]>>({});
  const [enabled, setEnabled] = useState(true);
  /** The company's requests left (one message is one), and whether the last message was refused for lack of them. */
  const [balance, setBalance] = useState<number | null>(null);
  const [noCredit, setNoCredit] = useState(false);
  /** The file being made for download, by its id. */
  const [fetching, setFetching] = useState<string | null>(null);
  async function fetchFile(messageId: number, f: { id: string; name: string }) {
    setFetching(f.id);
    try {
      await downloadFile(`/assistant/messages/${messageId}/files/${f.id}`, f.name);
    } catch (e) {
      setError(errText(e));
    } finally {
      setFetching(null);
    }
  }
  const [text, setText] = useState('');
  const [sendingIn, setSendingIn] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [attached, setAttached] = useState<Attached | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyAction, setBusyAction] = useState<number | null>(null);
  const [secrets, setSecrets] = useState<Record<number, string[]>>({});
  /** Conversations with a task running in the background: watched until its result arrives. */
  const [working, setWorking] = useState<number[]>([]);
  const sendingRef = useRef(sendingIn);
  sendingRef.current = sendingIn;
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const currentRef = useRef<Key>(current);
  currentRef.current = current;

  const messages = byThread[String(current)] ?? (isDraft(current) ? [] : null);
  const sending = !!sendingIn[String(current)];

  const loadThreads = () =>
    apiRequest<{ enabled: boolean; threads: AssistantThread[]; balance?: number }>('/assistant')
      .then((r) => { setEnabled(r.enabled); setBalance(r.balance ?? null); if ((r.balance ?? 1) > 0) setNoCredit(false); setThreads(r.threads); setWorking(r.threads.filter((t) => t.working).map((t) => t.id)); return r.threads; })
      .catch((e) => { setError(errText(e)); setThreads([]); return [] as AssistantThread[]; });

  async function open(key: Key) {
    setListOpen(false);
    setCurrent(key);
    setError(null);
    setAttached(null);
    if (isDraft(key) || sendingIn[String(key)]) return;
    try {
      const r = await apiRequest<{ messages: AssistantMessage[]; thread: AssistantThread }>(`/assistant/threads/${key}`);
      setByThread((cur) => ({ ...cur, [String(key)]: r.messages }));
      if (r.thread.working) setWorking((w) => (w.includes(key) ? w : [...w, key]));
    } catch (e) {
      setError(errText(e));
    }
  }

  useEffect(() => { loadThreads(); }, []);

  // a task in the background posts its result into its conversation: check those conversations until it is there
  useEffect(() => {
    if (!working.length) return;
    const timer = setInterval(async () => {
      for (const id of working) {
        if (sendingRef.current[String(id)]) continue;
        const r = await apiRequest<{ messages: AssistantMessage[]; thread: AssistantThread }>(`/assistant/threads/${id}`).catch(() => null);
        if (!r) continue;
        setByThread((cur) => ({ ...cur, [String(id)]: r.messages }));
        if (!r.thread.working) {
          setWorking((w) => w.filter((x) => x !== id));
          loadThreads();
        }
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [working]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages?.length, sending, current]);

  const put = (key: Key, f: (cur: AssistantMessage[]) => AssistantMessage[]) => setByThread((all) => ({ ...all, [String(key)]: f(all[String(key)] ?? []) }));

  async function send(raw?: string) {
    const body = (raw ?? text).trim();
    const key = current;
    if (!body || sendingIn[String(key)]) return;
    setSendingIn((s) => ({ ...s, [String(key)]: true }));
    setError(null);
    const temp: AssistantMessage = { id: -Date.now(), role: 'user', body, at: new Date().toISOString(), file: attached ? { name: attached.name, rows: attached.rows } : null, actions: [] };
    put(key, (cur) => [...cur, temp]);
    setText('');
    const file = attached;
    setAttached(null);
    try {
      const r = await apiRequest<{ threadId: number; thread: AssistantThread; messages: AssistantMessage[] }>('/assistant/messages', { method: 'POST', body: { body, fileId: file?.fileId, ...(isDraft(key) ? {} : { threadId: key }) } });
      if (isDraft(key)) {
        // the new conversation now has its id: its messages move under it, and the screen follows if it is still open
        setByThread((all) => { const next = { ...all, [String(r.threadId)]: r.messages }; delete next[String(key)]; return next; });
        if (currentRef.current === key) setCurrent(r.threadId);
      } else {
        put(key, (cur) => [...cur.filter((m) => m.id !== temp.id), ...r.messages]);
      }
      if (r.thread.working) setWorking((w) => (w.includes(r.threadId) ? w : [...w, r.threadId]));
      loadThreads();
    } catch (e) {
      put(key, (cur) => cur.filter((m) => m.id !== temp.id));
      if (currentRef.current === key) { setText(body); setAttached(file); }
      if (e instanceof ApiError && e.code === 'ASSISTANT_NO_CREDIT') { setNoCredit(true); setBalance(0); }
      else setError(errText(e));
    } finally {
      setSendingIn((s) => ({ ...s, [String(key)]: false }));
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
    setByThread((all) => Object.fromEntries(Object.entries(all).map(([k, list]) => [k, list.map((m) => ({ ...m, actions: m.actions.map((x) => (x.id === a.id ? { ...x, ...a } : x)) }))])));

  async function decide(id: number, how: 'confirm' | 'cancel') {
    const key = current;
    setBusyAction(id);
    setError(null);
    if (how === 'confirm') patchAction({ id, status: 'running' });
    try {
      const r = await apiRequest<{ action: AssistantAction; messages?: AssistantMessage[]; secret?: string[] }>(`/assistant/actions/${id}/${how}`, { method: 'POST', body: {} });
      patchAction(r.action);
      if (r.secret?.length) setSecrets((cur) => ({ ...cur, [id]: r.secret! }));
      if (r.messages?.length) put(key, (cur) => [...cur, ...r.messages!]);
    } catch (e) {
      setError(errText(e));
      if (!isDraft(key)) open(key);
    } finally {
      setBusyAction(null);
    }
  }

  async function remove(t: AssistantThread) {
    if (!window.confirm(`حذف المحادثة «${t.title}»؟`)) return;
    try {
      await apiRequest(`/assistant/threads/${t.id}`, { method: 'DELETE' });
      setByThread((all) => { const next = { ...all }; delete next[String(t.id)]; return next; });
      if (current === t.id) setCurrent(newDraft());
      loadThreads();
    } catch (e) {
      setError(errText(e));
    }
  }

  const title = isDraft(current) ? 'محادثة جديدة' : threads?.find((t) => t.id === current)?.title ?? 'المساعد الذكي';
  const running = new Set([...Object.entries(sendingIn).filter(([, v]) => v).map(([k]) => k), ...working.map(String)]).size;
  const taskHere = !isDraft(current) && working.includes(current);

  return (
    <div className="chat-conv assistant">
      <div className="chat-conv-head">
        {onBack && <button type="button" className="chat-back" onClick={onBack} aria-label="رجوع">→</button>}
        <span className="chat-avatar assistant" aria-hidden="true"><span className="material-symbols-outlined">smart_toy</span></span>
        <div>
          <b>المساعد الذكي</b>
          <span>{listOpen ? 'محادثاتك' : title}{balance !== null && <> · <Link href="/assistant-credits" className="assistant-balance">{balance} طلب متبقٍ</Link></>}</span>
        </div>
        <button type="button" className={`assistant-clear${listOpen ? ' on' : ''}`} onClick={() => { if (!listOpen) loadThreads(); setListOpen(!listOpen); }} title="محادثاتك" aria-label="محادثاتك">
          <span className="material-symbols-outlined">forum</span>
          {running > 0 && <span className="assistant-badge">{running}</span>}
        </button>
        <button type="button" className="assistant-clear" onClick={() => open(newDraft())} title="محادثة جديدة" aria-label="محادثة جديدة"><span className="material-symbols-outlined">edit_square</span></button>
      </div>
      {listOpen ? (
        <div className="chat-msgs assistant-threads">
          {threads === null && <p className="hint chat-pad">جاري التحميل…</p>}
          {threads?.length === 0 && <p className="hint chat-pad">لا توجد محادثات بعد. كل طلب جديد يبدأ محادثة منفصلة.</p>}
          {threads?.map((t) => (
            <div key={t.id} className={`assistant-thread${t.id === current ? ' current' : ''}`}>
              <button type="button" className="assistant-thread-open" onClick={() => open(t.id)}>
                <b>{t.title}</b>
                <span>{working.includes(t.id) || t.working ? 'ينفّذ مهمة في الخلفية…' : sendingIn[String(t.id)] || t.busy ? 'يكتب الآن…' : when(t.updatedAt)}</span>
              </button>
              <button type="button" className="assistant-thread-del" onClick={() => remove(t)} disabled={!!sendingIn[String(t.id)] || t.busy || working.includes(t.id) || t.working} title="حذف المحادثة" aria-label="حذف المحادثة">
                <span className="material-symbols-outlined">delete</span>
              </button>
            </div>
          ))}
        </div>
      ) : (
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
            {m.role === 'assistant' ? <Markdown text={m.body} /> : <p>{m.body}</p>}
            {m.files?.map((f) => (
              <button type="button" key={f.id} className="assistant-download" disabled={fetching === f.id} onClick={() => fetchFile(m.id, f)}>
                <span className="material-symbols-outlined">{fetching === f.id ? 'progress_activity' : f.name.endsWith('.csv') ? 'csv' : 'table_view'}</span>
                <span className="assistant-download-name">{f.name}</span>
                <span className="material-symbols-outlined">download</span>
              </button>
            ))}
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
        {taskHere && !sending && <p className="assistant-working"><span className="material-symbols-outlined">progress_activity</span>جارٍ تنفيذ المهمة في الخلفية، وستظهر النتيجة هنا. يمكنك متابعة الحديث.</p>}
        <div ref={endRef} />
      </div>
      )}
      {noCredit && (
        <div className="assistant-nocredit" role="alert">
          <b>انتهى رصيد طلبات المساعد الذكي</b>
          <span>كل رسالة للمساعد تُحسب طلبًا واحدًا. اشحن الرصيد لتكمل.</span>
          <Link href="/assistant-credits" className="primary">اشحن الرصيد</Link>
        </div>
      )}
      {error && <p className="chat-error" role="alert">{error}</p>}
      {!listOpen && <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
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
      </form>}
    </div>
  );
}

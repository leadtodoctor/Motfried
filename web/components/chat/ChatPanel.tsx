'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { AssistantChat } from './AssistantChat';

export interface ChatThread {
  id: number; kind: 'support' | 'internal'; companyId: string; memberId: string | null; title: string; subtitle: string;
  side: 'asker' | 'answerer'; lastMessageAt: string | null; lastPreview: string | null; unread: number;
}
export interface ChatMessage { id: number; threadId: number; side: 'asker' | 'answerer'; senderId: string; senderName: string; body: string; at: string }
interface Member { id: string; name: string; roleName: string }

const POLL_LIST_MS = 15_000;
const POLL_THREAD_MS = 5_000;
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
const clock = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(new Date(iso));

/**
 * The live connection (socket.io): a short-lived token from the API, then rooms on the server announce new messages.
 * Returns whether it is connected; while it is not, the panel polls instead, so the chat works either way.
 */
function useChatSocket(onMessage: (p: { threadId: number; message: ChatMessage }) => void) {
  const [live, setLive] = useState(false);
  const handler = useRef(onMessage);
  handler.current = onMessage;
  useEffect(() => {
    let socket: { disconnect: () => void } | null = null;
    let stopped = false;
    (async () => {
      try {
        const first = await apiRequest<{ url: string | null; path: string; namespace: string; token: string }>('/chat/socket');
        if (!first.url || stopped) return;
        const { io } = await import('socket.io-client');
        const s = io(`${first.url}${first.namespace}`, {
          path: first.path,
          transports: ['websocket', 'polling'],
          // every (re)connection asks for a fresh token: they last ten minutes
          auth: (cb: (data: object) => void) => {
            apiRequest<{ token: string }>('/chat/socket').then((r) => cb({ token: r.token })).catch(() => cb({ token: first.token }));
          },
        });
        socket = s;
        s.on('connect', () => setLive(true));
        s.on('disconnect', () => setLive(false));
        s.on('connect_error', () => setLive(false));
        s.on('chat:message', (p: { threadId: number; message: ChatMessage }) => handler.current(p));
      } catch {
        setLive(false);
      }
    })();
    return () => {
      stopped = true;
      socket?.disconnect();
    };
  }, []);
  return live;
}

/**
 * المحادثات: the threads the signed-in user has (support with the platform; a company's members with its CRM Admins) and
 * one open conversation, and «المساعد الذكي» when `withAssistant` (the dashboard's window). `layout="page"` shows list and conversation side by side; `layout="widget"` one at a time.
 */
export function ChatPanel({ layout, onUnread, withAssistant = false }: { layout: 'page' | 'widget'; onUnread?: (n: number) => void; withAssistant?: boolean }) {
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [picking, setPicking] = useState(false);
  /** «المساعد الذكي» is open instead of a thread. */
  const [assistant, setAssistant] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<number | null>(null);
  activeRef.current = activeId;

  const loadThreads = useCallback(async () => {
    try {
      const r = await apiRequest<{ threads: ChatThread[]; unread: number }>('/chat/threads');
      setThreads(r.threads);
      onUnread?.(r.unread);
    } catch (e) {
      setError(errText(e));
    }
  }, [layout, onUnread]);

  const loadMessages = useCallback(async (id: number, after?: number) => {
    const r = await apiRequest<{ messages: ChatMessage[] }>(`/chat/threads/${id}/messages${after ? `?after=${after}` : ''}`);
    if (activeRef.current !== id) return;
    setMessages((cur) => {
      const base = after ? cur : [];
      const seen = new Set(base.map((m) => m.id));
      return [...base, ...r.messages.filter((m) => !seen.has(m.id))];
    });
  }, []);

  const live = useChatSocket(({ threadId, message }) => {
    if (threadId === activeRef.current) {
      setMessages((cur) => (cur.some((m) => m.id === message.id) ? cur : [...cur, message]));
      apiRequest(`/chat/threads/${threadId}/read`, { method: 'POST', body: {} }).catch(() => undefined);
    }
    loadThreads();
  });

  useEffect(() => { loadThreads(); }, [loadThreads]);
  useEffect(() => {
    if (live) return;
    const t = setInterval(loadThreads, POLL_LIST_MS);
    return () => clearInterval(t);
  }, [live, loadThreads]);

  useEffect(() => {
    setMessages([]);
    if (activeId === null) return;
    loadMessages(activeId).then(loadThreads).catch((e) => setError(errText(e)));
  }, [activeId, loadMessages, loadThreads]);

  const lastId = messages.length ? messages[messages.length - 1].id : undefined;
  useEffect(() => {
    if (live || activeId === null) return;
    const t = setInterval(() => loadMessages(activeId, lastId).catch(() => undefined), POLL_THREAD_MS);
    return () => clearInterval(t);
  }, [live, activeId, lastId, loadMessages]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length, activeId]);

  const active = useMemo(() => threads?.find((t) => t.id === activeId) ?? null, [threads, activeId]);
  const canStart = !!threads?.some((t) => t.kind === 'support' && t.side === 'asker'); // a CRM Admin

  async function send() {
    const body = text.trim();
    if (!body || activeId === null || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await apiRequest<{ message: ChatMessage }>(`/chat/threads/${activeId}/messages`, { method: 'POST', body: { body } });
      setMessages((cur) => (cur.some((m) => m.id === r.message.id) ? cur : [...cur, r.message]));
      setText('');
      loadThreads();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSending(false);
    }
  }

  async function startWith(memberId: string) {
    try {
      const t = await apiRequest<ChatThread>(`/chat/with/${memberId}`, { method: 'POST', body: {} });
      setPicking(false);
      await loadThreads();
      setActiveId(t.id);
    } catch (e) {
      setError(errText(e));
    }
  }

  async function openPicker() {
    setPicking(true);
    if (!members) apiRequest<Member[]>('/chat/members').then(setMembers).catch((e) => setError(errText(e)));
  }

  const list = (
    <div className="chat-list">
      <div className="chat-list-head">
        <b>المحادثات</b>
        {canStart && <button type="button" className="chat-new" onClick={openPicker}>+ محادثة مع موظف</button>}
      </div>
      {picking && (
        <div className="chat-picker">
          {!members && <p className="hint">…</p>}
          {members?.length === 0 && <p className="hint">لا يوجد موظفون بعد.</p>}
          {members?.map((m) => (
            <button type="button" key={m.id} onClick={() => startWith(m.id)}><b>{m.name}</b><span>{m.roleName}</span></button>
          ))}
          <button type="button" className="chat-picker-close" onClick={() => setPicking(false)}>إلغاء</button>
        </div>
      )}
      {withAssistant && <button type="button" className={`chat-item${assistant ? ' on' : ''}`} onClick={() => { setActiveId(null); setAssistant(true); }}>
        <span className="chat-avatar assistant" aria-hidden="true"><span className="material-symbols-outlined">smart_toy</span></span>
        <span className="chat-item-body">
          <b>المساعد الذكي</b>
          <span>تقارير، شرح الخطوات، وتجهيز المهام</span>
        </span>
      </button>}
      {threads === null && <p className="hint chat-pad">جاري التحميل…</p>}
      {threads?.length === 0 && <p className="hint chat-pad">لا توجد محادثات بعد.</p>}
      {threads?.map((t) => (
        <button type="button" key={t.id} className={`chat-item${t.id === activeId ? ' on' : ''}`} onClick={() => { setAssistant(false); setActiveId(t.id); }}>
          <span className={`chat-avatar ${t.kind}`} aria-hidden="true">{t.kind === 'support' ? '🛟' : t.title.slice(0, 1)}</span>
          <span className="chat-item-body">
            <b>{t.title}</b>
            <span>{t.lastPreview || t.subtitle}</span>
          </span>
          {t.unread > 0 && <span className="chat-badge">{t.unread}</span>}
        </button>
      ))}
    </div>
  );

  const conversation = assistant ? (
    <AssistantChat onBack={layout === 'widget' ? () => setAssistant(false) : undefined} />
  ) : active ? (
    <div className="chat-conv">
      <div className="chat-conv-head">
        {layout === 'widget' && (
          <button type="button" className="chat-back" onClick={() => setActiveId(null)} aria-label="رجوع">→</button>
        )}
        <div>
          <b>{active.title}</b>
          <span>{active.subtitle}{live ? ' · متصل' : ''}</span>
        </div>
      </div>
      <div className="chat-msgs">
        {messages.length === 0 && <p className="hint chat-pad">{active.side === 'asker' ? 'اكتب رسالتك وسنرد عليك قريبًا.' : 'لا توجد رسائل بعد.'}</p>}
        {messages.map((m) => (
          <div key={m.id} className={`chat-msg ${m.side === active.side ? 'mine' : 'theirs'}`}>
            {m.side !== active.side && <span className="chat-who">{m.senderName}</span>}
            <p>{m.body}</p>
            <time>{clock(m.at)}</time>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea
          value={text} onChange={(e) => setText(e.target.value)} placeholder="اكتب رسالة…" rows={1} maxLength={2000}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button type="submit" className="primary" disabled={!text.trim() || sending}>{sending ? '…' : 'إرسال'}</button>
      </form>
    </div>
  ) : (
    <div className="chat-conv chat-empty"><p className="hint">اختار محادثة من القايمة.</p></div>
  );

  if (layout === 'widget') return <div className="chat chat-widget">{active || assistant ? conversation : list}</div>;
  return (
    <div className="chat chat-page">
      {list}
      {conversation}
    </div>
  );
}

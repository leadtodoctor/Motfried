'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { ChatPanel } from './ChatPanel';

/** The chat button every company user has in the corner of the dashboard; it opens the conversations in a small window. */
export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const onUnread = useCallback((n: number) => setUnread(n), []);

  // the badge stays right while the window is closed
  useEffect(() => {
    if (open) return;
    const load = () => apiRequest<{ unread: number }>('/chat/threads').then((r) => setUnread(r.unread)).catch(() => undefined);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [open]);

  return (
    <>
      {open && (
        <div className="chat-window" role="dialog" aria-label="المحادثات">
          <ChatPanel layout="widget" onUnread={onUnread} withAssistant />
        </div>
      )}
      <button type="button" className="chat-fab" onClick={() => setOpen((v) => !v)} aria-label="المحادثات" aria-expanded={open}>
        <span className="material-symbols-outlined" aria-hidden="true">{open ? 'close' : 'chat'}</span>
        {!open && unread > 0 && <span className="chat-fab-badge">{unread}</span>}
      </button>
    </>
  );
}

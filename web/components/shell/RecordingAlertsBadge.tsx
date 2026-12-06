'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/http';

const EVENT = 'motfried:recording-alerts';
/** The newest alert this browser has already announced, so each one is announced once (per browser). */
const SEEN_KEY = 'motfried:recording-alert-announced';
const POLL_MS = 60_000;

interface Latest { id: number; rep_name: string; lead_name: string | null; phone_number: string; occurred_at: number }
interface Count { count: number; latest: Latest | null }

const clock = (ms: number) => new Date(ms).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
const readSeen = () => { try { return Number(window.localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
const writeSeen = (id: number) => { try { window.localStorage.setItem(SEEN_KEY, String(id)); } catch { /* private mode: announced again next visit */ } };
const canNotify = () => typeof window !== 'undefined' && 'Notification' in window;

/**
 * The missing-recording alerts in the dashboard:
 *  - the number on «تسجيلات المكالمات» in the sidebar (open alerts: they stay until the CRM Admin writes «تم الاطلاع»);
 *  - a notification the moment a new one opens: a card on the screen, and the browser's own notification when allowed,
 *    both leading to the recordings page.
 * Read when the dashboard opens, every minute, and whenever the tab comes back into view.
 */
export function RecordingAlertsBadge() {
  const router = useRouter();
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [card, setCard] = useState<{ latest: Latest; count: number } | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const path = useRef(pathname);
  path.current = pathname;

  const open = useCallback(() => {
    setCard(null);
    if (path.current === '/recordings') router.refresh();
    else router.push('/recordings');
  }, [router]);

  useEffect(() => {
    setPermission(canNotify() ? Notification.permission : 'unsupported');
    const show = (n: number) => {
      const el = document.getElementById('nav-badge-recordings');
      if (!el) return;
      el.textContent = n > 99 ? '99+' : String(n);
      el.classList.toggle('hidden', n <= 0);
      el.title = n > 0 ? `${n} مكالمة بدون تسجيل` : '';
    };
    const announce = (r: Count) => {
      const latest = r.latest;
      if (!latest || latest.id <= readSeen()) return;
      writeSeen(latest.id);
      setCard({ latest, count: r.count });
      if (canNotify() && Notification.permission === 'granted') {
        try {
          const who = latest.lead_name ? `${latest.lead_name} (${latest.phone_number})` : latest.phone_number;
          const n = new Notification('مكالمة بدون تسجيل', {
            body: `${latest.rep_name} مع ${who}، ${clock(latest.occurred_at)}`,
            tag: `recording-alert-${latest.id}`,
            lang: 'ar',
            dir: 'rtl',
          });
          n.onclick = () => { window.focus(); open(); n.close(); };
        } catch { /* some browsers allow notifications only from a service worker: the card on the screen is enough */ }
      }
    };
    const load = () =>
      apiRequest<Count>('/recordings/alerts/count')
        .then((r) => { show(r.count); announce(r); })
        .catch(() => undefined);
    const onEvent = (e: Event) => show(Number((e as CustomEvent).detail) || 0);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = window.setInterval(load, POLL_MS);
    window.addEventListener(EVENT, onEvent);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENT, onEvent);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open]);

  async function allow() {
    if (!canNotify()) return;
    setPermission(await Notification.requestPermission());
  }

  const who = card ? (card.latest.lead_name ? `${card.latest.lead_name} (${card.latest.phone_number})` : card.latest.phone_number) : '';
  return (
    <AnimatePresence>
      {card && (
        <motion.div
          key={card.latest.id}
          className="rec-alert-pop"
          role="alert"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        >
          <span className="material-symbols-outlined rec-alert-pop-icon" aria-hidden="true">mic_off</span>
          <div className="rec-alert-pop-body">
            <strong>مكالمة بدون تسجيل</strong>
            <p>
              {card.latest.rep_name} مع {who}، {clock(card.latest.occurred_at)}.
              {card.count > 1 ? ` ${card.count} تنبيهات مفتوحة الآن.` : ''}
            </p>
            <div className="rec-alert-pop-actions">
              <button type="button" className="primary" onClick={open}>اعرض التنبيه</button>
              {permission === 'default' && <button type="button" onClick={allow}>فعّل إشعارات المتصفح</button>}
            </div>
          </div>
          <button type="button" className="rec-alert-pop-close" aria-label="إغلاق الإشعار" onClick={() => setCard(null)}>
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

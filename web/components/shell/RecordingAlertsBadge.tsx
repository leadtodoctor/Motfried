'use client';

import { useEffect } from 'react';
import { apiRequest } from '../../lib/http';

const EVENT = 'motfried:recording-alerts';

/**
 * The number on «تسجيلات المكالمات» in the sidebar: answered lead calls whose recording never arrived. Read when the
 * dashboard opens and every two minutes, and updated at once when the recordings page marks one seen.
 */
export function RecordingAlertsBadge() {
  useEffect(() => {
    const show = (n: number) => {
      const el = document.getElementById('nav-badge-recordings');
      if (!el) return;
      el.textContent = n > 99 ? '99+' : String(n);
      el.classList.toggle('hidden', n <= 0);
      el.title = n > 0 ? `${n} مكالمة بدون تسجيل` : '';
    };
    const load = () => apiRequest<{ count: number }>('/recordings/alerts/count').then((r) => show(r.count)).catch(() => undefined);
    const onEvent = (e: Event) => show(Number((e as CustomEvent).detail) || 0);
    void load();
    const timer = window.setInterval(load, 120_000);
    window.addEventListener(EVENT, onEvent);
    return () => { window.clearInterval(timer); window.removeEventListener(EVENT, onEvent); };
  }, []);
  return null;
}

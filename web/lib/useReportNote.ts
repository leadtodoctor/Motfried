'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './http';

export type NoteState = 'loading' | 'unloaded' | 'ready' | 'dirty' | 'saving' | 'saved' | 'failed';

/** One doctor's note while it is open: what is typed and what the server has. */
interface Session { id: string; text: string; saved: string; loaded: boolean; running: Promise<void> | null; timer?: ReturnType<typeof setTimeout> }

const SAVE_AFTER_MS = 800;
const reason = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ');

/**
 * «ملاحظات» of the doctor's report, kept on the server per doctor (GET/PUT /doctors/:id/report/note). It saves itself a
 * moment after typing stops, on leaving the box and on moving to another doctor; saves of one doctor go one after the
 * other, so an older text never lands on a newer one. The box stays closed until the saved note is in, so a failed load
 * cannot be typed over it.
 */
export function useReportNote(doctorId: string, onLostSave: (message: string) => void) {
  const [note, setNote] = useState('');
  const [state, setState] = useState<NoteState>('loading');
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Session | null>(null);
  const leaving = useRef<Promise<void>>(Promise.resolve());
  const lost = useRef(onLostSave);
  lost.current = onLostSave;

  const save = useCallback((s: Session): Promise<void> => {
    clearTimeout(s.timer);
    if (s.running) return s.running;
    if (!s.loaded || s.text === s.saved) return Promise.resolve();
    const open = () => current.current === s;
    s.running = (async () => {
      try {
        while (s.text !== s.saved) {
          const sent = s.text;
          if (open()) { setState('saving'); setError(null); }
          await apiRequest(`/doctors/${s.id}/report/note`, { method: 'PUT', body: { note: sent } });
          s.saved = sent;
        }
        if (open()) setState('saved');
      } catch (e) {
        if (open()) { setState('failed'); setError(reason(e)); } else lost.current(`لم تُحفظ ملاحظات التقرير السابق: ${reason(e)}`);
      } finally {
        s.running = null;
      }
    })();
    return s.running;
  }, []);

  /** Reads the saved note; what was typed meanwhile is never replaced. */
  const load = useCallback(async (s: Session) => {
    const open = () => current.current === s;
    try {
      await leaving.current;
      const before = s.text;
      const r = await apiRequest<{ note: string }>(`/doctors/${s.id}/report/note`);
      if (!open() || s.running || s.text !== before || s.text !== s.saved) return;
      s.text = s.saved = r.note;
      s.loaded = true;
      setNote(r.note); setState('ready'); setError(null);
    } catch (e) {
      if (open() && !s.loaded) { setState('unloaded'); setError(reason(e)); }
    }
  }, []);

  useEffect(() => {
    setNote(''); setError(null); setState('loading');
    if (!doctorId) return;
    const s: Session = { id: doctorId, text: '', saved: '', loaded: false, running: null };
    current.current = s;
    void load(s);
    // a page left open shows what another manager wrote since, once it is looked at again
    const onFocus = () => { if (s.loaded && s.text === s.saved && !s.running) void load(s); };
    const onHide = () => { if (document.visibilityState === 'hidden') void save(s); };
    const onLeave = (e: BeforeUnloadEvent) => { if (s.text !== s.saved) { void save(s); e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onLeave);
      current.current = null;
      leaving.current = save(s);
    };
  }, [doctorId, load, save]);

  const change = (text: string) => {
    const s = current.current;
    if (!s?.loaded) return;
    s.text = text;
    setNote(text);
    clearTimeout(s.timer);
    if (!s.running) setState(text === s.saved ? 'saved' : 'dirty');
    s.timer = setTimeout(() => void save(s), SAVE_AFTER_MS);
  };
  const flush = () => { if (current.current) void save(current.current); };
  const retry = () => {
    const s = current.current;
    if (!s) return;
    if (s.loaded) void save(s); else { setState('loading'); setError(null); void load(s); }
  };
  return { note, state, error, change, flush, retry };
}

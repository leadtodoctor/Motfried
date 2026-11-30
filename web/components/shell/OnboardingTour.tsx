'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../../lib/http';
import { TOUR_OPEN_EVENT, TOUR_QUICK_EVENT, tourStorageKey, type TourStep } from '../../lib/tour';

const CARD_W = 372;
const GAP = 18;
const DESKTOP = 860;

interface Box { top: number; left: number; width: number; height: number }

const remember = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* private window: the server flag still holds */ } };
const remembered = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };

/**
 * The welcome tour: one window per part of the dashboard, pointing at its item in the sidebar. It opens by itself the
 * first time a person signs in (until they finish or skip it), and again whenever the sidebar's «جولة تعريفية» button
 * fires TOUR_OPEN_EVENT (through the chooser of GuidedSetup on a company dashboard). On a phone the sidebar is a hidden drawer, so the window sits at the bottom with no pointer.
 */
export function OnboardingTour({
  steps,
  userId,
  autoStart,
  persist,
  direct = false,
}: {
  steps: TourStep[];
  userId: string;
  /** Open by itself when this person has not seen it yet. */
  autoStart: boolean;
  /** Keep the "seen" flag on the server (company members); the platform admin's lives in the browser only. */
  persist: boolean;
  /** Opens straight from «جولة تعريفية» (the platform's menu, where there is no guided setup to choose from). */
  direct?: boolean;
}) {
  const key = tourStorageKey(userId);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  /** Opened again from «جولة تعريفية»: the short form, without the tips. */
  const [brief, setBrief] = useState(false);
  const [spot, setSpot] = useState<Box | null>(null);
  const [card, setCard] = useState<{ top: number; left: number } | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const reduce = useReducedMotion();
  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;

  // First visit: ask the server once (the browser's copy skips the request on later pages).
  useEffect(() => {
    if (!autoStart || !steps.length || remembered(key)) return;
    if (!persist) { setOpen(true); return; }
    let alive = true;
    apiRequest<{ seen: boolean }>('/onboarding/tour')
      .then((r) => { if (!alive) return; if (r.seen) remember(key); else setOpen(true); })
      .catch(() => undefined); // no answer: better no tour than one that comes back on every page
    return () => { alive = false; };
  }, [autoStart, persist, key, steps.length]);

  useEffect(() => {
    const replay = () => { setIndex(0); setBrief(true); setOpen(true); };
    const events = direct ? [TOUR_QUICK_EVENT, TOUR_OPEN_EVENT] : [TOUR_QUICK_EVENT];
    for (const e of events) window.addEventListener(e, replay);
    return () => { for (const e of events) window.removeEventListener(e, replay); };
  }, [direct]);

  const finish = useCallback(() => {
    setOpen(false);
    remember(key);
    if (persist) apiRequest('/onboarding/tour', { method: 'POST', body: { seen: true } }).catch(() => undefined);
  }, [key, persist]);

  const go = useCallback((d: number) => setIndex((i) => Math.max(0, Math.min(steps.length - 1, i + d))), [steps.length]);

  // Where the window goes: beside the sidebar item it explains, or centred when there is none on screen.
  const place = useCallback(() => {
    const el = step?.target ? document.querySelector<HTMLElement>(`#nav [data-tour="${step.target}"]`) : null;
    const wide = window.innerWidth > DESKTOP;
    if (!el || !wide) { setSpot(null); setCard(null); return; }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) { setSpot(null); setCard(null); return; }
    const pad = 4;
    setSpot({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
    const rtl = document.documentElement.dir !== 'ltr';
    const left = rtl ? r.left - GAP - CARD_W : r.right + GAP;
    const top = Math.max(16, Math.min(r.top + r.height / 2 - 120, window.innerHeight - 300));
    setCard({ top, left: Math.max(16, Math.min(left, window.innerWidth - CARD_W - 16)) });
  }, [step?.target]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = step?.target ? document.querySelector<HTMLElement>(`#nav [data-tour="${step.target}"]`) : null;
    el?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    place();
    const again = window.setTimeout(place, reduce ? 0 : 340); // after the sidebar has finished scrolling
    window.addEventListener('resize', place);
    return () => { window.clearTimeout(again); window.removeEventListener('resize', place); };
  }, [open, index, place, reduce, step?.target]);

  useEffect(() => { if (open) primary.current?.focus({ preventScroll: true }); }, [open, index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const rtl = document.documentElement.dir !== 'ltr';
      if (e.key === 'Escape') finish();
      else if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) (last ? finish() : go(1));
      else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, last, go, finish]);

  if (!open || !step || typeof document === 'undefined') return null;
  const pct = Math.round(((index + 1) / steps.length) * 100);

  // Into <body>: the page column animates with transforms, which would move a fixed window with it.
  return createPortal(
    <div className="tour" role="presentation">
      {spot ? (
        <div className="tour-spot" aria-hidden="true" style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />
      ) : (
        <div className="tour-scrim" aria-hidden="true" />
      )}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step.id}
          className={`tour-card${card ? ' docked' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-title"
          aria-describedby="tour-body"
          style={card ? { top: card.top, left: card.left } : undefined}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.99 }}
          transition={{ duration: reduce ? 0.12 : 0.28, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="tour-head">
            <span className="tour-icon material-symbols-outlined" aria-hidden="true">{step.icon}</span>
            <span className="tour-count">{index + 1} من {steps.length}</span>
            <button type="button" className="tour-skip" onClick={finish}>{last ? 'إغلاق' : 'تخطّي الجولة'}</button>
          </div>
          <h2 id="tour-title" className="tour-title">{step.title}</h2>
          <p id="tour-body" className="tour-body">{step.body}</p>
          {step.tip && !brief && <p className="tour-tip">{step.tip}</p>}
          <div className="tour-progress" aria-hidden="true"><span style={{ transform: `scaleX(${pct / 100})` }} /></div>
          <div className="tour-actions">
            {index > 0 && <button type="button" onClick={() => go(-1)}>السابق</button>}
            <button type="button" className="primary" ref={primary} onClick={() => (last ? finish() : go(1))}>
              {last ? 'ابدأ العمل' : index === 0 ? 'ابدأ الجولة' : 'التالي'}
            </button>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>,
    document.body,
  );
}

'use client';

import { AnimatePresence, motion, useDragControls, useMotionValue, useReducedMotion } from 'motion/react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { briefSteps, goStepFor, guideStepsFor, guideStorageKey, type GuideStep } from '../../lib/guide';
import { GUIDE_SIGNAL_EVENT } from '../../lib/guide-signal';
import { apiRequest } from '../../lib/http';
import type { Terms } from '../../lib/terms';
import { TOUR_OPEN_EVENT, TOUR_QUICK_EVENT, tourStorageKey } from '../../lib/tour';

type Mode = 'full' | 'brief';
interface Box { top: number; left: number; width: number; height: number }
interface Saved { mode: Mode; index: number }

const CARD_W = 380;
const PAD = 8;
const GAP = 16;
const EDGE = 16;
const EASE = [0.23, 1, 0.32, 1] as const;

const read = (key: string): Saved | null => {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return v && (v.mode === 'full' || v.mode === 'brief') && Number.isInteger(v.index) ? v : null; } catch { return null; }
};
const write = (key: string, v: Saved | null) => { try { if (v) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch { /* private window */ } };
const seenLocally = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };

/** The elements a step lights: the first selector that matches anything on screen, its first match or all of them. */
function targets(step: GuideStep): HTMLElement[] {
  for (const sel of step.target ?? []) {
    const found = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (found.length) return step.union ? found : [found[0]];
  }
  return [];
}

/** The rectangle around the elements, kept inside the window (a tall form is lit only where it shows). */
function boxOf(els: HTMLElement[]): Box | null {
  if (!els.length) return null;
  let top = Infinity, left = Infinity, right = -Infinity, bottom = -Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    top = Math.min(top, r.top); left = Math.min(left, r.left); right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  }
  const vw = window.innerWidth, vh = window.innerHeight;
  top = Math.max(top - PAD, 4); left = Math.max(left - PAD, 4); right = Math.min(right + PAD, vw - 4); bottom = Math.min(bottom + PAD, vh - 4);
  if (right - left < 8 || bottom - top < 8) return null; // off screen (the closed drawer on a phone)
  return { top, left, width: right - left, height: bottom - top };
}

/** Left of the lit element where there is room (the menu is on the right), else below, above, right, or a corner. */
function cardSpot(box: Box | null, h: number): { top: number; left: number } | null {
  if (!box || window.innerWidth < 720) return null;
  const vw = window.innerWidth, vh = window.innerHeight, w = Math.min(CARD_W, vw - EDGE * 2);
  const clampTop = (t: number) => Math.max(EDGE, Math.min(t, vh - h - EDGE));
  const clampLeft = (l: number) => Math.max(EDGE, Math.min(l, vw - w - EDGE));
  const midTop = clampTop(box.top + box.height / 2 - h / 2);
  if (box.left - GAP - w >= EDGE) return { top: midTop, left: box.left - GAP - w };
  if (vh - (box.top + box.height) - GAP - h >= EDGE) return { top: box.top + box.height + GAP, left: clampLeft(box.left + box.width / 2 - w / 2) };
  if (box.top - GAP - h >= EDGE) return { top: box.top - GAP - h, left: clampLeft(box.left + box.width / 2 - w / 2) };
  if (vw - (box.left + box.width) - GAP - w >= EDGE) return { top: midTop, left: box.left + box.width + GAP };
  return { top: vh - h - EDGE, left: EDGE };
}

/** A menu item's own words: its icon is a ligature («manage_accounts») whose text must not end up in a sentence. */
function navLabel(id: string): string | null {
  const el = document.querySelector(`#nav [data-tour="${id}"] .nav-label`) ?? document.querySelector(`#nav [data-tour="${id}"]`);
  if (!el) return null;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.material-symbols-outlined, .count').forEach((n) => n.remove());
  return copy.textContent?.replace(/\s+/g, ' ').trim() || null;
}

/** The element «اضغط هنا» presses for the person: the step's first target that exists, shown or not (a closed drawer). */
function pressable(step: GuideStep): HTMLElement | null {
  for (const sel of step.target ?? []) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return el;
  }
  return null;
}

const same = (a: Box | null, b: Box | null) => (!a || !b ? a === b : Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);

/**
 * The guided setup (lib/guide.ts): it lights the real button or form of each step, dims and blocks the rest of the
 * page, points at where to press when a step lives on another page (it never moves the page by itself), and moves on
 * once the person has done what the step asks (a click, a
 * signal from the page, an element showing up, an address). It starts by itself for a new company owner, keeps its
 * place across reloads, and can be skipped at any moment. The sidebar's «جولة تعريفية» opens a chooser: the short
 * sections tour, or this setup again in its one-line form.
 */
export function GuidedSetup({
  terms,
  userId,
  name,
  navIds,
  groups,
  canSetUp,
  autoStart,
}: {
  terms: Terms;
  userId: string;
  name?: string;
  navIds: string[];
  groups: string[];
  /** The person can do the setup (the company owner with the pages it needs). */
  canSetUp: boolean;
  /** Start by itself when the person has never seen the welcome (a new owner right after registering). */
  autoStart: boolean;
}) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const key = guideStorageKey(userId);
  const tourKey = tourStorageKey(userId);
  const full = useMemo(() => guideStepsFor(terms, { name, navIds, groups }), [terms, name, navIds, groups]);
  const [state, setState] = useState<Saved | null>(null);
  const [chooser, setChooser] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const done = useRef<number>(-1);
  /** A step reached with «السابق»: what it waits for may already be true (its page is open), so it waits for a press. */
  const cameBack = useRef<number>(-1);
  const drag = useDragControls();
  /** Where the person dragged the window to: it stays there for the following steps until the guide closes. */
  const [moved, setMoved] = useState<{ top: number; left: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dx = useMotionValue(0);
  const dy = useMotionValue(0);
  const root = useRef<HTMLDivElement>(null);
  // the drag offset becomes the window's own place before the next paint
  useLayoutEffect(() => { dx.set(0); dy.set(0); }, [moved, dx, dy]);

  const steps = useMemo(() => (state?.mode === 'brief' ? briefSteps(full) : full), [state?.mode, full]);
  const index = state ? Math.min(state.index, steps.length - 1) : 0;
  const current = state ? steps[index] : undefined;
  // on the wrong page: first a window that shows where to press to get there (the guide never moves the page itself)
  const go = useMemo(() => {
    if (!current || typeof document === 'undefined') return null;
    const label = (id: string) => navLabel(id);
    return goStepFor(current, pathname, label);
  }, [current, pathname]);
  // a link the person just pressed is still loading its page: wait a moment before asking them to go there
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const t = window.setTimeout(() => setSettled(true), 700);
    return () => window.clearTimeout(t);
  }, [current, pathname]);
  const step = go ? (settled ? go : undefined) : current;

  const save = useCallback((v: Saved | null) => { setState(v); write(key, v); }, [key]);

  // A guide left half-way (a reload, a full page load) continues; a new owner gets it by themselves.
  useEffect(() => {
    if (!canSetUp) return;
    const saved = read(key);
    if (saved) { setState(saved); return; }
    if (!autoStart || seenLocally(tourKey)) return;
    let alive = true;
    apiRequest<{ seen: boolean }>('/onboarding/tour')
      .then((r) => { if (alive && !r.seen) save({ mode: 'full', index: 0 }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [autoStart, canSetUp, key, tourKey, save]);

  // «جولة تعريفية»: choose between the sections tour and the setup; without the setup it is the sections tour.
  useEffect(() => {
    const open = () => (canSetUp ? setChooser(true) : window.dispatchEvent(new Event(TOUR_QUICK_EVENT)));
    window.addEventListener(TOUR_OPEN_EVENT, open);
    return () => window.removeEventListener(TOUR_OPEN_EVENT, open);
  }, [canSetUp]);

  const finish = useCallback(() => {
    save(null);
    setMoved(null);
    try { localStorage.setItem(tourKey, '1'); } catch { /* the server flag still holds */ }
    apiRequest('/onboarding/tour', { method: 'POST', body: { seen: true } }).catch(() => undefined);
  }, [save, tourKey]);

  const goTo = useCallback((i: number) => {
    if (!state) return;
    if (i >= steps.length) return finish();
    const to = Math.max(0, i);
    cameBack.current = to < index ? to : -1;
    save({ mode: state.mode, index: to });
  }, [state, steps.length, save, finish, index]);

  /** Moves on once per step, however many of its conditions fire. */
  const advance = useCallback(() => {
    if (done.current === index) return;
    done.current = index;
    goTo(index + 1);
  }, [index, goTo]);

  useEffect(() => { done.current = -1; }, [index, state?.mode]);

  // Follows the lit element as the page moves, and watches for what the step waits for.
  useEffect(() => {
    if (!step) return;
    let scrolled = false;
    const tick = () => {
      const els = targets(step);
      if (els.length && !scrolled) {
        scrolled = true;
        els[0].scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      }
      const b = boxOf(els);
      setBox((old) => (same(old, b) ? old : b));
      const c = cardSpot(b, card.current?.offsetHeight ?? 280);
      setSpot((old) => (old && c && Math.abs(old.top - c.top) < 1 && Math.abs(old.left - c.left) < 1) || (!old && !c) ? old : c);
      if (step.go) return; // reaching the page swaps this window for the real step; it does not count as one
      if (cameBack.current === index) return; // went back to it: it moves on only when the person acts again
      if (step.wait?.appear && document.querySelector(step.wait.appear)) advance();
      if (step.wait?.path && window.location.pathname === step.wait.path) advance();
    };
    tick();
    const id = window.setInterval(tick, 200);
    window.addEventListener('resize', tick);
    return () => { window.clearInterval(id); window.removeEventListener('resize', tick); };
  }, [step, reduce, advance, index]);

  // A click on the lit element.
  useEffect(() => {
    if (!step?.wait?.click || step.go) return;
    const onClick = (e: MouseEvent) => {
      if (targets(step).some((el) => el.contains(e.target as Node))) window.setTimeout(advance, 150);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [step, advance]);

  // A signal from the page (an account created, a sheet linked…).
  useEffect(() => {
    const want = step?.wait?.signal;
    if (!want) return;
    const on = (e: Event) => { if ((e as CustomEvent).detail === want) window.setTimeout(advance, 250); };
    window.addEventListener(GUIDE_SIGNAL_EVENT, on);
    return () => window.removeEventListener(GUIDE_SIGNAL_EVENT, on);
  }, [step, advance]);

  useEffect(() => { if (step && !step.wait) primary.current?.focus({ preventScroll: true }); }, [step]);

  if (typeof document === 'undefined') return null;

  const chooserWindow = chooser && (
    <div className="guide-choose-back" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setChooser(false)}>
      <motion.div className="guide-choose" role="dialog" aria-modal="true" aria-labelledby="guide-choose-t" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.26, ease: EASE }}>
        <h2 id="guide-choose-t">جولة تعريفية</h2>
        <p className="guide-choose-sub">اختر ما يناسبك الآن.</p>
        <button type="button" className="guide-option" onClick={() => { setChooser(false); window.dispatchEvent(new Event(TOUR_QUICK_EVENT)); }}>
          <span className="material-symbols-outlined" aria-hidden="true">explore</span>
          <span><b>تعرّف على الأقسام</b><small>نافذة لكل قسم في القائمة: النظرة العامة، والعمل اليومي، والفريق، والبيانات، والمالية، والإعدادات، مع صفحات كل قسم.</small></span>
        </button>
        <button type="button" className="guide-option" onClick={() => { setChooser(false); save({ mode: 'brief', index: 0 }); }}>
          <span className="material-symbols-outlined" aria-hidden="true">checklist</span>
          <span><b>خطوات الإعداد العملية</b><small>{`حساب ${terms.rep}، ثم ${terms.unit}، ثم ${terms.campaign} وشيتها، بتعليمة من سطر واحد لكل خطوة.`}</small></span>
        </button>
        <button type="button" className="guide-choose-cancel" onClick={() => setChooser(false)}>إلغاء</button>
      </motion.div>
    </div>
  );

  if (!step) return chooserWindow ? createPortal(chooserWindow, document.body) : null; // also: between pages

  const waiting = !!step.wait;
  const canBack = index > 0;
  const canPress = !!(step.go || step.wait?.click) && !!pressable(step);
  const press = () => pressable(step)?.click();
  // Passing over a step (no sheet yet…) goes to where it leads, past the steps that only follow from it; it never
  // presses anything on the page.
  const skip = () => {
    const to = step.skipTo ? steps.findIndex((s) => s.id === step.skipTo) : -1;
    if (to > index) goTo(to);
    else advance();
  };
  // A step that is done when the wizard's next screen appears ([data-cw-step="…"] itself): «التالي» presses the wizard's
  // own button, so the screen and this window never part (a form not filled in yet stays, with its message). A step
  // inside the same screen (a sheet's columns, its review) just moves the window on.
  const next = () => {
    if (step.skippable) return skip();
    const nextScreen = /^\[data-cw-step="[^"]+"\]$/.test(step.wait?.appear ?? '');
    const own = nextScreen ? document.querySelector<HTMLButtonElement>('[data-cw-step] [data-guide="cw-next"]') : null;
    if (own) { if (!own.disabled) own.click(); return; }
    advance();
  };
  const startDrag = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    drag.start(e);
  };
  const place = moved ?? spot;
  const pct = Math.round(((index + 1) / steps.length) * 100);
  const vw = window.innerWidth, vh = window.innerHeight;

  return createPortal(
    <div className="guide" role="presentation" ref={root}>
      {box ? (
        <>
          {/* everything but the lit element is dimmed and does not take clicks */}
          <div className="guide-block" style={{ top: 0, left: 0, width: vw, height: box.top }} />
          <div className="guide-block" style={{ top: box.top + box.height, left: 0, width: vw, height: Math.max(0, vh - box.top - box.height) }} />
          <div className="guide-block" style={{ top: box.top, left: 0, width: box.left, height: box.height }} />
          <div className="guide-block" style={{ top: box.top, left: box.left + box.width, width: Math.max(0, vw - box.left - box.width), height: box.height }} />
          <motion.div
            className={`guide-spot${waiting ? ' guide-live' : ''}`}
            aria-hidden="true"
            initial={false}
            animate={{ top: box.top, left: box.left, width: box.width, height: box.height }}
            transition={reduce ? { duration: 0 } : { duration: 0.34, ease: EASE }}
          />
        </>
      ) : (
        // nothing to light yet (a form still opening): dim the page, and let it be used when the step waits for it
        <div className={`guide-scrim${waiting ? ' see-through' : ''}`} aria-hidden="true" />
      )}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${state?.mode}-${step.id}`}
          ref={card}
          className={`guide-card${place ? ' docked' : ''}${dragging ? ' dragging' : ''}`}
          role="dialog"
          aria-modal="false"
          aria-labelledby="guide-title"
          aria-describedby="guide-body"
          style={place ? { top: place.top, left: place.left, x: dx, y: dy } : { x: dx, y: dy }}
          drag
          dragControls={drag}
          dragListener={false}
          dragMomentum={false}
          dragElastic={0}
          dragConstraints={root}
          onDragStart={() => setDragging(true)}
          onDragEnd={() => {
            setDragging(false);
            const r = card.current?.getBoundingClientRect();
            if (r) setMoved({ top: Math.round(r.top), left: Math.round(r.left) });
          }}
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          transition={{ duration: reduce ? 0.12 : 0.26, ease: EASE }}
        >
          <div className="guide-head" onPointerDown={startDrag} title="اسحب من هنا لتحريك النافذة">
            <span className="guide-grip material-symbols-outlined" aria-hidden="true">drag_indicator</span>
            <span className="guide-icon material-symbols-outlined" aria-hidden="true">{step.icon}</span>
            <span className="guide-count">{index + 1} من {steps.length}</span>
            <button type="button" className="guide-skip" onClick={finish}>{index === steps.length - 1 ? 'إغلاق' : 'تخطّي الإعداد'}</button>
          </div>
          <h2 id="guide-title" className="guide-title">{step.title}</h2>
          <p id="guide-body" className="guide-body">{step.body}</p>
          {step.list && (
            <ol className="guide-list">
              {step.list.map((x) => <li key={x}>{x}</li>)}
            </ol>
          )}
          {step.tip && <p className="guide-tip">{step.tip}</p>}
          <div className="guide-progress" aria-hidden="true"><span style={{ transform: `scaleX(${pct / 100})` }} /></div>
          <div className="guide-actions">
            {waiting && (
              <span className="guide-wait" role="status"><span className="guide-dot" aria-hidden="true" />{step.go ? 'بانتظار انتقالك' : 'بانتظار تنفيذ الخطوة'}</span>
            )}
            {canBack && <button type="button" onClick={() => goTo(index - 1)}>السابق</button>}
            {waiting ? (
              <>
                {!step.go && (
                  <button type="button" className="guide-pass" onClick={next}>{step.skippable ? 'تخطّي هذه الخطوة' : 'التالي'}</button>
                )}
                {canPress && <button type="button" className="primary" onClick={press}>اضغط هنا</button>}
              </>
            ) : (
              <button type="button" className="primary" ref={primary} onClick={advance}>
                {index === steps.length - 1 ? 'ابدأ العمل' : index === 0 ? 'ابدأ' : 'التالي'}
              </button>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
      {chooserWindow}
    </div>,
    document.body,
  );
}

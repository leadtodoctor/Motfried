'use client';

import { useEffect, useRef } from 'react';
import { LOADER_ITEMS, LOADER_STORAGE_KEY, loaderItemFor, loaderPercent, nextProgress } from '../../lib/loader';

const TITLE = 'جارٍ تحميل متفرّد';
const INFO = 'متفرّد منصة تجمع عملاءك وحجوزاتك ومتابعاتك وفريق المبيعات في مكان واحد.';
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';

/** Each word sits in a clipped box so it can rise into view from below (the lines are rendered on the server, hidden until the script runs). */
const Words = ({ text }: { text: string }) => (
  <>
    {text.split(' ').map((w, i, all) => (
      <span key={i}>
        <span className="ld-mask"><span className="ld-word">{w}</span></span>
        {i < all.length - 1 ? ' ' : null}
      </span>
    ))}
  </>
);

/**
 * The first-load screen, after the reference site's opening: a dark curtain with a title that rises word by word, a hairline
 * progress bar with a counter box riding its end, status lines that slide through, and a short line about the product.
 * It plays once per browser session (see the inline script in app/layout.tsx), waits for the page and the fonts, and then lifts away
 * while the page's own entrance animations start underneath (they are paused until this moment).
 */
export function LoadingScreen() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const html = document.documentElement;
    const done = () => {
      html.classList.remove('is-loading');
      html.dataset.loader = 'done';
      el.hidden = true;
      try { sessionStorage.setItem(LOADER_STORAGE_KEY, '1'); } catch { /* private window: it simply plays again next time */ }
    };
    if (html.dataset.loader === 'skip' || !html.classList.contains('is-loading')) return done();

    const q = <T extends HTMLElement>(sel: string) => Array.from(el.querySelectorAll<T>(sel));
    const track = el.querySelector<HTMLElement>('.ld-track')!;
    const cursor = el.querySelector<HTMLElement>('.ld-cursor')!;
    const pct = el.querySelector<HTMLElement>('.ld-pct')!;
    const items = q('.ld-item');
    const rise = (nodes: HTMLElement[], base: number, step: number, duration = 800) =>
      nodes.forEach((n, i) => n.animate([{ transform: 'translateY(160%)' }, { transform: 'translateY(0)' }], { duration, delay: base + i * step, easing: EASE_OUT, fill: 'both' }));

    el.classList.add('ld-on');
    rise(q('.ld-title .ld-word'), 120, 70);
    rise(q('.ld-info .ld-word'), 520, 22, 700);

    let ready = document.readyState === 'complete';
    let fontsReady = !document.fonts;
    const check = () => { ready = ready || document.readyState === 'complete'; };
    window.addEventListener('load', check);
    document.fonts?.ready.then(() => { fontsReady = true; }).catch(() => { fontsReady = true; });
    const giveUp = window.setTimeout(() => { ready = true; fontsReady = true; }, 8000); // never trap the visitor behind a stuck request

    let shown = -1;
    const show = (i: number) => {
      if (i === shown) return;
      const prev = items[shown];
      if (prev) prev.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-160%)' }], { duration: 450, easing: EASE_OUT, fill: 'forwards' });
      const next = items[i];
      if (next) next.animate([{ transform: 'translateY(160%)' }, { transform: 'translateY(0)' }], { duration: 600, delay: prev ? 120 : 300, easing: EASE_OUT, fill: 'forwards' });
      shown = i;
    };

    let p = 0;
    let last = performance.now();
    const start = last;
    let raf = 0;
    let leaving = false;
    const leave = () => {
      leaving = true;
      el.classList.remove('ld-on'); // rows fade out, then the curtain lifts
      window.setTimeout(() => {
        html.classList.remove('is-loading'); // the page's entrance animations start as the curtain moves
        el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], { duration: 850, easing: EASE_IN_OUT, fill: 'forwards' }).finished.then(done, done);
      }, 320);
    };
    const frame = (now: number) => {
      const dt = now - last;
      last = now;
      p = nextProgress(p, ready && fontsReady ? 1 : 0.9, dt, now - start);
      track.style.transform = `scaleX(${p})`;
      cursor.style.setProperty('--p', String(p));
      pct.textContent = loaderPercent(p);
      show(loaderItemFor(p, items.length));
      if (p >= 0.999 && !leaving) { leave(); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(giveUp);
      window.removeEventListener('load', check);
    };
  }, []);

  return (
    <div className="loader" ref={root} aria-hidden="true">
      <div className="ld-row ld-row-title">
        <p className="ld-title"><Words text={TITLE} /></p>
      </div>
      <div className="ld-row">
        <div className="ld-bar">
          <div className="ld-track" />
          <div className="ld-cursor"><span className="ld-pct">000%</span></div>
        </div>
      </div>
      <div className="ld-row ld-row-foot">
        <div className="ld-list">
          {LOADER_ITEMS.map((t) => <span className="ld-item" key={t}>{t}</span>)}
        </div>
        <p className="ld-info"><Words text={INFO} /></p>
      </div>
    </div>
  );
}

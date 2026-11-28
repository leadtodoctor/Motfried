'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ALL_ICONS, ICON_GROUPS, searchIcons } from '../../lib/icon-catalog';

const WORDS = new Map(ALL_ICONS);
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Choose one icon from the catalogue for a menu page. The top of the window shows the page exactly as the menu will
 * draw it with the icon under the pointer, so the choice is made by looking, not by reading names. Search matches the
 * Arabic words and the English name; the group chips jump through the catalogue.
 */
export function IconPicker({
  open,
  label,
  current,
  original,
  busy,
  onPick,
  onClose,
}: {
  open: boolean;
  /** The page's name as the menu shows it. */
  label: string;
  /** The icon it shows now. */
  current: string;
  /** The page's own icon (what «الأيقونة الأصلية» puts back). */
  original: string;
  busy?: boolean;
  /** `null` puts the page's own icon back. */
  onPick: (icon: string | null) => void;
  onClose: () => void;
}) {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState(current);
  const [hover, setHover] = useState<string | null>(null);
  const [group, setGroup] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setChosen(current);
    setGroup(null);
    const previous = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => search.current?.focus(), 60);
    return () => {
      clearTimeout(t);
      previous?.focus?.();
    };
  }, [open, current]);

  const results = useMemo(() => (q.trim() ? searchIcons(q) : null), [q]);
  const shown = hover ?? chosen;

  function jump(i: number | null) {
    setGroup(i);
    setQ('');
    requestAnimationFrame(() => {
      const el = i === null ? null : body.current?.querySelector<HTMLElement>(`[data-group="${i}"]`);
      body.current?.scrollTo({ top: el ? el.offsetTop - 8 : 0, behavior: reduce ? 'auto' : 'smooth' });
    });
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!busy) onClose();
    } else if (e.key === 'Tab' && panel.current) {
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  const tile = (name: string) => (
    <button
      key={name}
      type="button"
      className={`ip-tile${name === chosen ? ' on' : ''}`}
      title={WORDS.get(name) ?? name}
      aria-label={WORDS.get(name) ?? name}
      aria-pressed={name === chosen}
      onClick={() => setChosen(name)}
      onDoubleClick={() => !busy && onPick(name === original ? null : name)}
      onMouseEnter={() => setHover(name)}
      onMouseLeave={() => setHover(null)}
      onFocus={() => setHover(name)}
      onBlur={() => setHover(null)}
    >
      {name === chosen && <motion.span className="ip-tile-ring" layoutId="ip-ring" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 560, damping: 36 }} />}
      <span className="material-symbols-outlined" aria-hidden="true">
        {name}
      </span>
    </button>
  );

  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="ip-backdrop"
          dir="rtl"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
          onKeyDown={onKey}
        >
          <motion.div
            ref={panel}
            className="ip-panel"
            role="dialog"
            aria-modal="true"
            aria-label={`أيقونة «${label}»`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98, transition: { duration: 0.14 } }}
            transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.8 }}
          >
            <header className="ip-head">
              <div className="ip-preview" aria-live="polite">
                <span className="ip-preview-note">هكذا ستظهر في القائمة</span>
                <span className="ip-preview-item">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={shown}
                      className="material-symbols-outlined"
                      aria-hidden="true"
                      initial={reduce ? false : { opacity: 0, scale: 0.6, rotate: -20 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={reduce ? undefined : { opacity: 0, scale: 0.6 }}
                      transition={{ type: 'spring', stiffness: 600, damping: 30 }}
                    >
                      {shown}
                    </motion.span>
                  </AnimatePresence>
                  <span className="ip-preview-label">{label}</span>
                </span>
              </div>
              <button type="button" className="ip-close" aria-label="إغلاق" onClick={onClose} disabled={busy}>
                <span className="material-symbols-outlined" aria-hidden="true">close</span>
              </button>
            </header>

            <div className="ip-tools">
              <label className="ip-search">
                <span className="material-symbols-outlined" aria-hidden="true">search</span>
                <input
                  ref={search}
                  type="search"
                  value={q}
                  placeholder={`ابحث في ${ALL_ICONS.length} أيقونة: مكالمة، مال، أسنان…`}
                  aria-label="ابحث عن أيقونة"
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
              <div className="ip-chips" role="tablist" aria-label="مجموعات الأيقونات">
                <button type="button" role="tab" aria-selected={!results && group === null} className={!results && group === null ? 'on' : ''} onClick={() => jump(null)}>
                  الكل
                </button>
                {ICON_GROUPS.map((g, i) => (
                  <button key={g.title} type="button" role="tab" aria-selected={!results && group === i} className={!results && group === i ? 'on' : ''} onClick={() => jump(i)}>
                    {g.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="ip-body" ref={body}>
              {results ? (
                results.length ? (
                  <div className="ip-grid">{results.map(tile)}</div>
                ) : (
                  <p className="ip-empty">لا توجد أيقونة بهذه الكلمة. جرّب كلمة أقصر أو تصفّح المجموعات.</p>
                )
              ) : (
                ICON_GROUPS.map((g, i) => (
                  <section key={g.title} data-group={i} className="ip-group">
                    <h4>{g.title}</h4>
                    <div className="ip-grid">{g.icons.map(([n]) => tile(n))}</div>
                  </section>
                ))
              )}
            </div>

            <footer className="ip-foot">
              <button type="button" className="primary" disabled={busy || chosen === current} onClick={() => onPick(chosen === original ? null : chosen)}>
                {busy ? 'جارٍ الحفظ…' : 'استخدم الأيقونة'}
              </button>
              {current !== original && (
                <button type="button" disabled={busy} onClick={() => onPick(null)}>
                  أعد الأيقونة الأصلية
                </button>
              )}
              <button type="button" className="ip-cancel" disabled={busy} onClick={onClose}>
                إلغاء
              </button>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

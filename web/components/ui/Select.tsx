'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/** What `onChange` receives: shaped like a native change event so `e.target.value` keeps working at every call site. */
export interface SelectChangeEvent {
  target: { value: string; name?: string };
  currentTarget: { value: string; name?: string };
}

export interface SelectProps {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (e: SelectChangeEvent) => void;
  onBlur?: () => void;
  name?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  /** `<option>` (and `<optgroup>`) elements, exactly as for a native `<select>`. */
  children?: ReactNode;
}

interface Opt {
  value: string;
  label: string;
  disabled: boolean;
}

const SEARCH_FROM = 9;
const EASE = [0.23, 1, 0.32, 1] as const;

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

function collect(children: ReactNode, out: Opt[]) {
  Children.forEach(children, (ch) => {
    if (!isValidElement(ch)) return;
    const p = ch.props as { value?: string | number; disabled?: boolean; children?: ReactNode };
    if (ch.type === Fragment || ch.type === 'optgroup') return collect(p.children, out);
    if (ch.type === 'option') {
      const label = textOf(p.children);
      out.push({ value: p.value === undefined ? label : String(p.value), label, disabled: !!p.disabled });
    }
  });
}

const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();

/**
 * The app's dropdown: a drop-in for `<select>` that keeps its API (option children, value/defaultValue, onChange with
 * e.target.value, name for forms) and replaces the browser's list with an animated panel — search for long lists,
 * full keyboard support (arrows, Home/End, Enter, Escape, type-ahead) and listbox semantics for screen readers.
 */
export function Select(props: SelectProps) {
  const { value, defaultValue, onChange, onBlur, name, id, disabled, autoFocus, className, style, title, placeholder } = props;
  const reduce = useReducedMotion();
  const uid = useId().replace(/:/g, '');
  const listId = `mfs-${uid}`;

  const options = useMemo(() => {
    const out: Opt[] = [];
    collect(props.children, out);
    return out;
  }, [props.children]);

  const controlled = value !== undefined;
  const [inner, setInner] = useState<string>(() => (defaultValue !== undefined ? String(defaultValue) : options.find((o) => !o.disabled)?.value ?? options[0]?.value ?? ''));
  const current = controlled ? String(value) : inner;
  const selected = options.find((o) => o.value === current) ?? (controlled ? undefined : options[0]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number; up: boolean } | null>(null);
  const [mounted, setMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const typed = useRef({ text: '', at: 0 });
  openRef.current = open;

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (autoFocus) trigger.current?.focus();
  }, [autoFocus]);

  const searchable = options.length >= SEARCH_FROM;
  const shown = useMemo(() => (query ? options.filter((o) => norm(o.label).includes(norm(query))) : options), [options, query]);

  const place = useCallback(() => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const gap = 6;
    const below = window.innerHeight - r.bottom - gap - 8;
    const above = r.top - gap - 8;
    const want = Math.min(320, options.length * 40 + (searchable ? 56 : 0) + 12);
    const up = below < Math.min(want, 220) && above > below;
    const width = Math.max(r.width, 200);
    const rtl = getComputedStyle(el).direction === 'rtl';
    let left = rtl ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    setPos({ top: up ? r.top - gap : r.bottom + gap, left, width, maxH: Math.max(140, Math.min(320, up ? above : below)), up });
  }, [options.length, searchable]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const on = () => place();
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, true);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('scroll', on, true);
    };
  }, [open, place]);

  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false);
      setQuery('');
      if (refocus) trigger.current?.focus();
      else onBlur?.();
    },
    [onBlur],
  );

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (trigger.current?.contains(t) || panel.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open, close]);

  function openPanel() {
    if (disabled) return;
    const i = options.findIndex((o) => o.value === current);
    setActive(i >= 0 ? i : options.findIndex((o) => !o.disabled));
    setOpen(true);
    requestAnimationFrame(() => (searchable ? searchBox.current : listBox.current)?.focus({ preventScroll: true }));
  }

  function choose(o: Opt) {
    if (o.disabled) return;
    if (!controlled) setInner(o.value);
    if (o.value !== current) onChange?.({ target: { value: o.value, name }, currentTarget: { value: o.value, name } });
    setOpen(false);
    setQuery('');
    trigger.current?.focus();
  }

  // keep the highlighted row in view
  useEffect(() => {
    if (!open || active < 0) return;
    listBox.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function move(from: number, step: number) {
    if (!shown.length) return -1;
    let i = from;
    for (let n = 0; n < shown.length; n++) {
      i = (i + step + shown.length) % shown.length;
      if (!shown[i].disabled) return i;
    }
    return from;
  }

  function onListKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => move(a, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => move(a < 0 ? 0 : a, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(move(-1, 1)); }
    else if (e.key === 'End') { e.preventDefault(); setActive(move(0, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) choose(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') { close(false); }
    else if (!searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key, at: now };
      const i = shown.findIndex((o) => !o.disabled && norm(o.label).startsWith(norm(typed.current.text)));
      if (i >= 0) setActive(i);
    }
  }

  function onTriggerKey(e: KeyboardEvent) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      openPanel();
    }
  }

  const empty = !selected || selected.value === '';
  const label = selected?.label || placeholder || '';

  return (
    <>
      <button
        ref={trigger}
        type="button"
        id={id}
        title={title ?? (label.length > 28 ? label : undefined)}
        className={`mf-select${open ? ' open' : ''}${empty ? ' empty' : ''}${className ? ` ${className}` : ''}`}
        style={style}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={props['aria-label']}
        aria-labelledby={props['aria-labelledby']}
        aria-describedby={props['aria-describedby']}
        aria-invalid={props['aria-invalid']}
        aria-required={props.required || undefined}
        onClick={() => (open ? close(true) : openPanel())}
        onKeyDown={onTriggerKey}
        onBlur={() => {
          if (!openRef.current) onBlur?.();
        }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={selected?.value ?? '_'}
            className="mf-select-value"
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: EASE }}
          >
            {label || ' '}
          </motion.span>
        </AnimatePresence>
        <motion.span className="mf-select-chevron" aria-hidden="true" animate={{ rotate: open ? 180 : 0 }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 26 }}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 6l4 4 4-4" />
          </svg>
        </motion.span>
      </button>
      {name !== undefined && <input type="hidden" name={name} value={current} />}

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={panel}
                className="mf-select-panel"
                dir={trigger.current ? getComputedStyle(trigger.current).direction : undefined}
                style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxH, transformOrigin: pos.up ? 'bottom center' : 'top center', translate: pos.up ? '0 -100%' : undefined }}
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: pos.up ? 8 : -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: pos.up ? 6 : -6, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', stiffness: 520, damping: 34, mass: 0.7 }}
              >
                {searchable && (
                  <div className="mf-select-search">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M20 20l-3.5-3.5" />
                    </svg>
                    <input
                      ref={searchBox}
                      type="search"
                      value={query}
                      placeholder="ابحث…"
                      aria-label="بحث في الخيارات"
                      aria-controls={listId}
                      aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setActive(0);
                      }}
                      onKeyDown={onListKey}
                    />
                  </div>
                )}
                <div
                  ref={listBox}
                  id={listId}
                  role="listbox"
                  tabIndex={-1}
                  className="mf-select-list"
                  aria-activedescendant={!searchable && active >= 0 ? `${listId}-${active}` : undefined}
                  onKeyDown={searchable ? undefined : onListKey}
                >
                  {shown.length === 0 && <div className="mf-select-none">لا توجد نتائج</div>}
                  {shown.map((o, i) => {
                    const isSel = o.value === current;
                    return (
                      <motion.div
                        key={`${o.value}-${i}`}
                        id={`${listId}-${i}`}
                        data-i={i}
                        role="option"
                        aria-selected={isSel}
                        aria-disabled={o.disabled || undefined}
                        className={`mf-option${isSel ? ' selected' : ''}${o.disabled ? ' disabled' : ''}${o.value === '' ? ' placeholder' : ''}`}
                        initial={reduce || i > 12 ? false : { opacity: 0, x: 6 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.2, delay: i > 12 ? 0 : i * 0.018, ease: EASE }}
                        onMouseMove={() => !o.disabled && active !== i && setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(o)}
                      >
                        {active === i && !o.disabled && (
                          <motion.span className="mf-option-hl" layoutId={`hl-${uid}`} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 600, damping: 40 }} />
                        )}
                        <span className="mf-option-label">{o.label || ' '}</span>
                        {isSel && (
                          <svg className="mf-option-check" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <motion.path d="M3.5 8.5l3 3 6-7" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3, delay: 0.08 }} />
                          </svg>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

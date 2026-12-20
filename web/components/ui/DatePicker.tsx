'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The date fields of the whole dashboard, in place of the browser's own date input: a field that reads like a date
 * («الثلاثاء 25 نوفمبر») and opens a calendar under it. `DateRangeField` adds the ranges people actually ask for
 * (اليوم، هذا الأسبوع، هذا الشهر، كل الأيام…) beside the calendar. Values stay `YYYY-MM-DD` strings, Cairo calendar
 * days, exactly as the native input gave them, so no page logic changes. Weeks start on Saturday.
 */

// ───────────────────────────── calendar arithmetic (local calendar days, no time zones) ─────────────────────────────

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
/** Column heads, Saturday first. */
const HEADS = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];

const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseIso(s: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);
/** Saturday on or before the day. */
const weekStart = (d: Date) => addDays(d, -((d.getDay() + 1) % 7));
/** Today in Cairo, as a local calendar day. */
export const cairoTodayDate = () => parseIso(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()))!;

/** «الثلاثاء 25 نوفمبر» (the year only when it is not this year). */
export function longDate(s: string, withWeekday = true): string {
  const d = parseIso(s);
  if (!d) return '';
  const year = d.getFullYear() === cairoTodayDate().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${withWeekday ? `${WEEKDAYS[d.getDay()]} ` : ''}${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
}

/** «1 – 7 نوفمبر»، «28 نوفمبر – 4 ديسمبر»، or one day when both ends are the same. */
export function rangeLabel(from: string, to: string): string {
  const a = parseIso(from);
  const b = parseIso(to);
  if (a && !b) return `من ${longDate(from, false)}`;
  if (!a && b) return `حتى ${longDate(to, false)}`;
  if (!a || !b) return '';
  if (from === to) return longDate(from);
  const thisYear = cairoTodayDate().getFullYear();
  const yr = (d: Date) => (d.getFullYear() === thisYear ? '' : ` ${d.getFullYear()}`);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]}${yr(b)}`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]}${a.getFullYear() === b.getFullYear() ? '' : yr(a)} – ${b.getDate()} ${MONTHS[b.getMonth()]}${yr(b)}`;
}

export interface RangePreset {
  key: string;
  label: string;
  /** Empty strings for both ends mean «every day». */
  range: (today: Date) => { from: string; to: string };
}

/** The ranges people ask for. Pages pick the ones that make sense for them (future days for bookings, past for reports). */
export const PRESETS: Record<string, RangePreset> = {
  today: { key: 'today', label: 'اليوم', range: (t) => ({ from: iso(t), to: iso(t) }) },
  yesterday: { key: 'yesterday', label: 'أمس', range: (t) => ({ from: iso(addDays(t, -1)), to: iso(addDays(t, -1)) }) },
  tomorrow: { key: 'tomorrow', label: 'غدًا', range: (t) => ({ from: iso(addDays(t, 1)), to: iso(addDays(t, 1)) }) },
  thisWeek: { key: 'thisWeek', label: 'هذا الأسبوع', range: (t) => ({ from: iso(weekStart(t)), to: iso(addDays(weekStart(t), 6)) }) },
  nextWeek: { key: 'nextWeek', label: 'الأسبوع القادم', range: (t) => ({ from: iso(addDays(weekStart(t), 7)), to: iso(addDays(weekStart(t), 13)) }) },
  next7: { key: 'next7', label: 'الأيام السبعة القادمة', range: (t) => ({ from: iso(t), to: iso(addDays(t, 6)) }) },
  last7: { key: 'last7', label: 'آخر 7 أيام', range: (t) => ({ from: iso(addDays(t, -6)), to: iso(t) }) },
  last30: { key: 'last30', label: 'آخر 30 يومًا', range: (t) => ({ from: iso(addDays(t, -29)), to: iso(t) }) },
  thisMonth: { key: 'thisMonth', label: 'هذا الشهر', range: (t) => ({ from: iso(new Date(t.getFullYear(), t.getMonth(), 1)), to: iso(new Date(t.getFullYear(), t.getMonth() + 1, 0)) }) },
  lastMonth: { key: 'lastMonth', label: 'الشهر الماضي', range: (t) => ({ from: iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: iso(new Date(t.getFullYear(), t.getMonth(), 0)) }) },
  all: { key: 'all', label: 'كل الأيام', range: () => ({ from: '', to: '' }) },
};

export const UPCOMING_PRESETS = ['today', 'tomorrow', 'thisWeek', 'nextWeek', 'next7', 'thisMonth', 'all'];
export const PAST_PRESETS = ['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth', 'all'];

/**
 * The first day a doctor (or project) has anything in the system: the API's `since` (the day it was added, or its first
 * lead if that is older), else the day of `created_at`. Date fields scoped to that doctor take it as their `min`, so days
 * before it show faded and cannot be picked.
 */
export function doctorSince(d: { since?: string | null; created_at?: string | null } | null | undefined): string | undefined {
  if (!d) return undefined;
  if (d.since && /^\d{4}-\d{2}-\d{2}$/.test(d.since)) return d.since;
  if (!d.created_at) return undefined;
  const t = new Date(d.created_at);
  return Number.isNaN(t.getTime()) ? undefined : new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(t);
}

/** Moves a «from» day that falls before `min` up to `min` (when another doctor is chosen, or the list arrives). */
export function useDateFloor(min: string | undefined, from: string, setFrom: (day: string) => void) {
  useEffect(() => {
    if (min && from && from < min) setFrom(min);
  }, [min, from, setFrom]);
}

// ───────────────────────────── shared popover ─────────────────────────────

const EASE = [0.23, 1, 0.32, 1] as const;

function usePopover(width: number) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  useEffect(() => setMounted(true), []);

  const place = useCallback(() => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = Math.min(width, window.innerWidth - 16);
    const need = 400;
    const below = window.innerHeight - r.bottom;
    const up = below < need && r.top > below;
    const rtl = getComputedStyle(el).direction === 'rtl';
    let left = rtl ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left, width: w, up });
  }, [width]);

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

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (trigger.current?.contains(t) || panel.current?.contains(t)) return;
      setOpen(false);
    };
    // Escape closes from anywhere (focus usually stays on the field while the month is open)
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return { trigger, panel, open, setOpen, mounted, pos };
}

function Popover({ state, label, children }: { state: ReturnType<typeof usePopover>; label: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const { panel, open, mounted, pos, setOpen, trigger } = state;
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && pos && (
        <motion.div
          ref={panel}
          role="dialog"
          aria-label={label}
          dir="rtl"
          className="mf-date-panel"
          style={{ top: pos.top, left: pos.left, width: pos.width, transformOrigin: pos.up ? 'bottom center' : 'top center', translate: pos.up ? '0 -100%' : undefined }}
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: pos.up ? 8 : -8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: pos.up ? 6 : -6, transition: { duration: 0.12 } }}
          transition={{ type: 'spring', stiffness: 520, damping: 34, mass: 0.7 }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function CalendarGlyph() {
  return (
    <svg className="mf-date-glyph" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}

function ClearButton({ onClear, label }: { onClear: () => void; label: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      className="mf-date-clear"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onClear();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onClear();
        }
      }}
    >
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </span>
  );
}

// ───────────────────────────── the month grid ─────────────────────────────

function Calendar({
  value,
  from,
  to,
  hover,
  onHover,
  onPick,
  min,
  max,
  initial,
}: {
  /** One chosen day (DateField). */
  value?: string;
  /** A range (DateRangeField); `to` empty while the second end is being chosen. */
  from?: string;
  to?: string;
  hover?: string;
  onHover?: (day: string | undefined) => void;
  onPick: (day: string) => void;
  min?: string;
  max?: string;
  initial: Date;
}) {
  const reduce = useReducedMotion();
  const today = iso(cairoTodayDate());
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));
  const [dir, setDir] = useState(0);
  const [focus, setFocus] = useState(() => iso(initial));
  const grid = useRef<HTMLDivElement>(null);

  const days = useMemo(() => {
    const first = weekStart(month);
    return Array.from({ length: 42 }, (_, i) => addDays(first, i));
  }, [month]);

  const go = (n: number) => {
    setDir(n);
    setMonth((m) => addMonths(m, n));
  };

  // the range as drawn: the hovered day stands in for the missing end
  const lo = from && (to || hover) ? (from < (to || hover)! ? from : (to || hover)!) : from;
  const hi = from && (to || hover) ? (from < (to || hover)! ? (to || hover)! : from) : from;
  const disabled = (d: string) => (!!min && d < min) || (!!max && d > max);

  function onKey(e: KeyboardEvent) {
    const steps: Record<string, number> = { ArrowLeft: 1, ArrowRight: -1, ArrowUp: -7, ArrowDown: 7, PageUp: -30, PageDown: 30 };
    if (e.key in steps) {
      e.preventDefault();
      const next = addDays(parseIso(focus) ?? initial, steps[e.key]);
      if (next.getMonth() !== month.getMonth() || next.getFullYear() !== month.getFullYear()) {
        setDir(next > month ? 1 : -1);
        setMonth(new Date(next.getFullYear(), next.getMonth(), 1));
      }
      setFocus(iso(next));
      requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${iso(next)}"]`)?.focus());
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!disabled(focus)) onPick(focus);
    }
  }

  return (
    <div className="mf-cal">
      <div className="mf-cal-head">
        <button type="button" className="mf-cal-nav" aria-label="الشهر السابق" disabled={!!min && iso(month) <= min} onClick={() => go(-1)}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 4l4 4-4 4" />
          </svg>
        </button>
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.strong
            key={`${month.getFullYear()}-${month.getMonth()}`}
            className="mf-cal-title"
            aria-live="polite"
            initial={reduce ? false : { opacity: 0, x: dir > 0 ? -14 : 14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? undefined : { opacity: 0, x: dir > 0 ? 14 : -14 }}
            transition={{ duration: 0.2, ease: EASE }}
          >
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </motion.strong>
        </AnimatePresence>
        <button type="button" className="mf-cal-nav" aria-label="الشهر التالي" disabled={!!max && iso(addMonths(month, 1)) > max} onClick={() => go(1)}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 4l-4 4 4 4" />
          </svg>
        </button>
      </div>
      <div className="mf-cal-heads" aria-hidden="true">
        {HEADS.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <div className="mf-cal-clip">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={`${month.getFullYear()}-${month.getMonth()}`}
            ref={grid}
            role="grid"
            className="mf-cal-grid"
            onKeyDown={onKey}
            onMouseLeave={() => onHover?.(undefined)}
            initial={reduce ? false : { opacity: 0, x: dir > 0 ? -24 : 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? undefined : { opacity: 0, x: dir > 0 ? 24 : -24 }}
            transition={{ duration: 0.22, ease: EASE }}
          >
            {days.map((d) => {
              const s = iso(d);
              const out = d.getMonth() !== month.getMonth();
              const off = disabled(s);
              const single = value === s;
              const edge = !!lo && (s === lo || s === hi);
              const inside = !!lo && !!hi && s > lo && s < hi;
              const cls = [
                'mf-day',
                out && 'out',
                s === today && 'today',
                (single || edge) && 'picked',
                inside && 'inside',
                lo && hi && lo !== hi && s === lo && 'start',
                lo && hi && lo !== hi && s === hi && 'end',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={s}
                  type="button"
                  role="gridcell"
                  data-day={s}
                  className={cls}
                  disabled={off}
                  tabIndex={s === focus ? 0 : -1}
                  aria-selected={single || edge || inside || undefined}
                  aria-current={s === today ? 'date' : undefined}
                  aria-label={longDate(s)}
                  onMouseEnter={() => onHover?.(s)}
                  onFocus={() => setFocus(s)}
                  onClick={() => onPick(s)}
                >
                  <span>{d.getDate()}</span>
                </button>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// ───────────────────────────── one day ─────────────────────────────

export function DateField({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = 'اختر التاريخ',
  clearable = false,
  disabled,
  required,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const pop = usePopover(316);
  const today = iso(cairoTodayDate());
  const initial = parseIso(value) ?? parseIso(max && today > max ? max : min && today < min ? min : today)!;
  const pick = (d: string) => {
    onChange(d);
    pop.setOpen(false);
    pop.trigger.current?.focus();
  };
  const todayAllowed = !(min && today < min) && !(max && today > max);
  return (
    <>
      <button
        ref={pop.trigger}
        id={id}
        type="button"
        className={`mf-date${pop.open ? ' open' : ''}${value ? '' : ' empty'}${className ? ` ${className}` : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        aria-label={ariaLabel ? `${ariaLabel}: ${value ? longDate(value) : placeholder}` : undefined}
        aria-required={required || undefined}
        onClick={() => pop.setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            pop.setOpen(true);
          }
        }}
      >
        <CalendarGlyph />
        <span className="mf-date-value">{value ? longDate(value) : placeholder}</span>
        {clearable && value && <ClearButton label="مسح التاريخ" onClear={() => onChange('')} />}
      </button>
      <Popover state={pop} label={ariaLabel ?? 'اختيار التاريخ'}>
        <Calendar value={value} onPick={pick} min={min} max={max} initial={initial} />
        <div className="mf-date-foot">
          <button type="button" className="mf-date-chip" disabled={!todayAllowed} onClick={() => pick(today)}>
            اليوم
          </button>
          {clearable && value && (
            <button type="button" className="mf-date-link" onClick={() => { onChange(''); pop.setOpen(false); }}>
              مسح
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}

// ───────────────────────────── a range ─────────────────────────────

export function DateRangeField({
  id,
  from,
  to,
  onChange,
  presets = PAST_PRESETS,
  placeholder = 'كل الأيام',
  min,
  max,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
  /** Keys of PRESETS, in the order shown. */
  presets?: string[];
  /** What the field says with no dates (every day). */
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const pop = usePopover(540);
  const uid = useId();
  const reduce = useReducedMotion();
  const todayDate = cairoTodayDate();
  // the first end picked, waiting for the second
  const [start, setStart] = useState<string | null>(null);
  const [hover, setHover] = useState<string | undefined>();
  useEffect(() => {
    if (!pop.open) {
      setStart(null);
      setHover(undefined);
    }
  }, [pop.open]);

  // a preset reaching before `min` starts at `min`; one wholly before it (or after `max`) cannot be chosen
  const bound = (r: { from: string; to: string }) => ({ from: r.from && min && r.from < min ? min : r.from, to: r.to && max && r.to > max ? max : r.to });
  const outOfBounds = (r: { from: string; to: string }) => (!!min && !!r.to && r.to < min) || (!!max && !!r.from && r.from > max);
  const list = presets.map((k) => PRESETS[k]).filter(Boolean);
  const activeKey = list.find((p) => {
    const r = bound(p.range(todayDate));
    return r.from === from && r.to === to;
  })?.key;
  const label = !from && !to ? placeholder : (activeKey && activeKey !== 'all' ? `${PRESETS[activeKey].label} · ` : '') + rangeLabel(from, to);

  const choose = (r: { from: string; to: string }) => {
    onChange(r);
    pop.setOpen(false);
    pop.trigger.current?.focus();
  };

  function pickDay(d: string) {
    if (!start) {
      setStart(d);
      return;
    }
    const [a, b] = start <= d ? [start, d] : [d, start];
    choose({ from: a, to: b });
  }

  const initial = parseIso(start ?? from) ?? parseIso(to) ?? (min && iso(todayDate) < min ? parseIso(min)! : todayDate);

  return (
    <>
      <button
        ref={pop.trigger}
        id={id}
        type="button"
        className={`mf-date mf-date-range${pop.open ? ' open' : ''}${from || to ? '' : ' empty'}${className ? ` ${className}` : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
        onClick={() => pop.setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            pop.setOpen(true);
          }
        }}
      >
        <CalendarGlyph />
        <span className="mf-date-value">{label}</span>
        {(from || to) && <ClearButton label="اعرض كل الأيام" onClear={() => onChange({ from: '', to: '' })} />}
      </button>
      <Popover state={pop} label={ariaLabel ?? 'اختيار الفترة'}>
        <div className="mf-range">
          <div className="mf-range-presets" role="listbox" aria-label="فترات جاهزة">
            {list.map((p) => {
              const on = p.key === activeKey || (p.key === 'all' && !from && !to);
              return (
                <button key={p.key} type="button" role="option" aria-selected={on} className={`mf-preset${on ? ' on' : ''}`} disabled={outOfBounds(p.range(todayDate))} onClick={() => choose(bound(p.range(todayDate)))}>
                  {on && <motion.span className="mf-preset-hl" layoutId={`preset-${uid}`} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 38 }} />}
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
          <div className="mf-range-cal">
            <Calendar
              from={start ?? from}
              to={start ? '' : to}
              hover={start ? hover : undefined}
              onHover={setHover}
              onPick={pickDay}
              min={min}
              max={max}
              initial={initial}
            />
            <p className="mf-range-hint" aria-live="polite">
              {start ? `من ${longDate(start, false)}، اختر يوم النهاية` : 'اختر يوم البداية ثم يوم النهاية، أو فترة جاهزة'}
            </p>
          </div>
        </div>
      </Popover>
    </>
  );
}

// ───────────────────────────── one month ─────────────────────────────

/** «نوفمبر 2026» for `YYYY-MM`. */
export function monthLabel(s: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(s ?? '');
  if (!m) return '';
  return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Same field and panel as DateField, for a whole month (`YYYY-MM`, like the browser's month input gave). */
export function MonthField({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = 'اختر الشهر',
  clearable = false,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** `YYYY-MM` */
  min?: string;
  max?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const pop = usePopover(316);
  const reduce = useReducedMotion();
  const todayDate = cairoTodayDate();
  const thisMonth = iso(todayDate).slice(0, 7);
  const valueYear = Number((value || thisMonth).slice(0, 4));
  const [year, setYear] = useState(valueYear);
  const [dir, setDir] = useState(0);
  useEffect(() => {
    if (pop.open) setYear(valueYear);
  }, [pop.open, valueYear]);
  const off = (m: string) => (!!min && m < min) || (!!max && m > max);
  const pick = (m: string) => {
    onChange(m);
    pop.setOpen(false);
    pop.trigger.current?.focus();
  };
  const go = (n: number) => {
    setDir(n);
    setYear((y) => y + n);
  };
  return (
    <>
      <button
        ref={pop.trigger}
        id={id}
        type="button"
        className={`mf-date${pop.open ? ' open' : ''}${value ? '' : ' empty'}${className ? ` ${className}` : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        aria-label={ariaLabel ? `${ariaLabel}: ${value ? monthLabel(value) : placeholder}` : undefined}
        onClick={() => pop.setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            pop.setOpen(true);
          }
        }}
      >
        <CalendarGlyph />
        <span className="mf-date-value">{value ? monthLabel(value) : placeholder}</span>
        {clearable && value && <ClearButton label="مسح الشهر" onClear={() => onChange('')} />}
      </button>
      <Popover state={pop} label={ariaLabel ?? 'اختيار الشهر'}>
        <div className="mf-cal">
          <div className="mf-cal-head">
            <button type="button" className="mf-cal-nav" aria-label="السنة السابقة" onClick={() => go(-1)}>
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 4l4 4-4 4" />
              </svg>
            </button>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.strong
                key={year}
                className="mf-cal-title"
                aria-live="polite"
                initial={reduce ? false : { opacity: 0, x: dir > 0 ? -14 : 14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? undefined : { opacity: 0, x: dir > 0 ? 14 : -14 }}
                transition={{ duration: 0.2, ease: EASE }}
              >
                {year}
              </motion.strong>
            </AnimatePresence>
            <button type="button" className="mf-cal-nav" aria-label="السنة التالية" onClick={() => go(1)}>
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 4l-4 4 4 4" />
              </svg>
            </button>
          </div>
          <div className="mf-cal-clip">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={year}
                role="grid"
                className="mf-cal-grid mf-cal-months"
                initial={reduce ? false : { opacity: 0, x: dir > 0 ? -24 : 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? undefined : { opacity: 0, x: dir > 0 ? 24 : -24 }}
                transition={{ duration: 0.22, ease: EASE }}
              >
                {MONTHS.map((name, i) => {
                  const m = `${year}-${pad(i + 1)}`;
                  const cls = ['mf-day', 'mf-month', m === thisMonth && 'today', m === value && 'picked'].filter(Boolean).join(' ');
                  return (
                    <button
                      key={m}
                      type="button"
                      role="gridcell"
                      className={cls}
                      disabled={off(m)}
                      aria-selected={m === value || undefined}
                      aria-current={m === thisMonth ? 'date' : undefined}
                      aria-label={`${name} ${year}`}
                      onClick={() => pick(m)}
                    >
                      <span>{name}</span>
                    </button>
                  );
                })}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
        <div className="mf-date-foot">
          <button type="button" className="mf-date-chip" disabled={off(thisMonth)} onClick={() => pick(thisMonth)}>
            هذا الشهر
          </button>
          {clearable && value && (
            <button type="button" className="mf-date-link" onClick={() => { onChange(''); pop.setOpen(false); }}>
              مسح
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}

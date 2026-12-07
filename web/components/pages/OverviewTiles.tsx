'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface OverviewBooking { id: number; leadId: number; name: string; doctor: string | null; service: string | null; time: string }
export interface OverviewLate { key: string; leadId: number; name: string; phone: string | null; rep: string | null; doctor: string | null }

type Key = 'leads' | 'new' | 'calls' | 'rate' | 'bookings' | 'late';
const EASE = [0.23, 1, 0.32, 1] as const;
const num = (n: number) => n.toLocaleString('en-US');

/**
 * The overview's number tiles. Each one opens a window in the middle of the screen with what is behind the number:
 * the split, the list, and the page to go on to.
 */
export function OverviewTiles({
  words,
  totalLeads,
  newLeadsToday,
  totalContacts,
  totalCalls,
  answeredCalls,
  bookings,
  late,
}: {
  words: { clients: string; client: string; bookings: string };
  totalLeads: number;
  /** Leads that entered the system today (Cairo day). */
  newLeadsToday: number;
  totalContacts: number;
  totalCalls: number;
  answeredCalls: number;
  bookings: OverviewBooking[];
  late: OverviewLate[];
}) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<Key | null>(null);
  const rate = totalCalls ? Math.round((answeredCalls / totalCalls) * 100) : 0;
  const missed = Math.max(0, totalCalls - answeredCalls);

  const tiles: { key: Key; label: string; value: string; hint?: string; tone: string }[] = [
    { key: 'leads', label: `إجمالي ${words.clients}`, value: num(totalLeads), hint: `كل ما دخل النظام · ${num(totalContacts)} رقم`, tone: 'var(--brand)' },
    { key: 'new', label: `${words.clients} جدد اليوم`, value: num(newLeadsToday), hint: newLeadsToday ? 'دخلوا النظام اليوم' : 'لم يدخل أحد اليوم بعد', tone: 'var(--accent, #7c3aed)' },
    { key: 'calls', label: 'مكالمات اليوم', value: num(totalCalls), hint: `${num(answeredCalls)} تم الرد عليها`, tone: 'var(--teal)' },
    { key: 'rate', label: 'نسبة الرد اليوم', value: `${rate}%`, hint: 'من مكالمات اليوم', tone: 'var(--good)' },
    { key: 'bookings', label: `${words.bookings} اليوم`, value: num(bookings.length), hint: bookings.length ? 'اضغط لعرض القائمة' : 'لا توجد حجوزات اليوم', tone: 'var(--violet)' },
    { key: 'late', label: 'متابعات متأخرة', value: num(late.length), hint: late.length ? 'تحتاج إلى اتصال الآن' : 'لا يوجد تأخير', tone: late.length ? 'var(--critical)' : 'var(--good)' },
  ];
  const current = tiles.find((t) => t.key === open);

  let body: ReactNode = null;
  let action: { href: string; label: string } | null = null;
  if (open === 'leads') {
    body = (
      <>
        <div className="ov-split">
          <Fact label={`${words.clients} (الليدز)`} value={num(totalLeads)} />
          <Fact label="جهات الاتصال" value={num(totalContacts)} />
        </div>
        <p className="ov-note">جهات الاتصال هي الأرقام المسجلة لـ{words.clients}، وقد يكون لـ{words.client} الواحد أكثر من رقم.</p>
      </>
    );
    action = { href: '/leads', label: `عرض ${words.clients}` };
  } else if (open === 'new') {
    body = (
      <>
        <div className="ov-split">
          <Fact label="دخلوا اليوم" value={num(newLeadsToday)} tone={newLeadsToday ? 'good' : undefined} />
          <Fact label={`إجمالي ${words.clients}`} value={num(totalLeads)} />
        </div>
        <p className="ov-note">كل {words.client} دخل النظام اليوم بتوقيت القاهرة، من الشيتات أو الرفع أو النماذج أو الإضافة اليدوية.</p>
      </>
    );
    action = { href: '/leads', label: `عرض ${words.clients}` };
  } else if (open === 'calls' || open === 'rate') {
    body = (
      <>
        {open === 'rate' && <Ring value={rate} />}
        <div className="ov-split">
          <Fact label="مكالمات اليوم" value={num(totalCalls)} />
          <Fact label="تم الرد عليها" value={num(answeredCalls)} tone="good" />
          <Fact label="لم يُرد عليها" value={num(missed)} tone="bad" />
        </div>
        {totalCalls > 0 && (
          <div className="ov-bar" aria-hidden="true">
            <motion.span className="good" initial={reduce ? false : { width: 0 }} animate={{ width: `${rate}%` }} transition={{ duration: 0.7, ease: EASE }} />
          </div>
        )}
        <p className="ov-note">{totalCalls ? `تم الرد على ${rate}% من مكالمات اليوم الصادرة، حسب سجل هواتف الموظفين.` : 'لم تُسجَّل مكالمات اليوم بعد.'}</p>
      </>
    );
    action = { href: '/calls', label: 'سجل المكالمات' };
  } else if (open === 'bookings') {
    body = bookings.length === 0 ? (
      <p className="ov-empty">لا توجد حجوزات اليوم.</p>
    ) : (
      <ul className="ov-list">
        {bookings.map((b) => (
          <li key={b.id}>
            <span className="ov-time" dir="ltr">{b.time}</span>
            <div className="ov-who">
              <Link href={`/leads/${b.leadId}`}>{b.name}</Link>
              {(b.doctor || b.service) && <small>{[b.doctor, b.service].filter(Boolean).join(' · ')}</small>}
            </div>
          </li>
        ))}
      </ul>
    );
    action = { href: '/bookings', label: `كل ${words.bookings}` };
  } else if (open === 'late') {
    body = late.length === 0 ? (
      <p className="ov-empty">لا توجد متابعات متأخرة، جميعها في موعدها.</p>
    ) : (
      <ul className="ov-list">
        {late.map((i) => (
          <li key={i.key}>
            <span className="ov-dot" aria-hidden="true" />
            <div className="ov-who">
              <Link href={`/leads/${i.leadId}`}>{i.name}</Link>
              {(i.rep || i.doctor) && <small>{[i.rep && `المسؤول: ${i.rep}`, i.doctor].filter(Boolean).join(' · ')}</small>}
            </div>
            {i.phone && <a className="ov-phone" href={`tel:${i.phone}`} dir="ltr">{i.phone}</a>}
          </li>
        ))}
      </ul>
    );
    action = { href: '/overdue', label: 'كل المتابعات المتأخرة' };
  }

  return (
    <>
      <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {tiles.map((t) => (
          <button key={t.key} type="button" className="tile clickable ov-tile" onClick={() => setOpen(t.key)} aria-haspopup="dialog">
            <span className="bar" style={{ background: t.tone }} />
            <div className="label">{t.label}</div>
            <div className="value">{t.value}</div>
            {t.hint && <div className="pct">{t.hint}</div>}
          </button>
        ))}
      </div>

      <Modal open={!!current} onClose={() => setOpen(null)} title={current?.label ?? ''} value={current?.value ?? ''} tone={current?.tone ?? 'var(--brand)'} action={action}>
        {body}
      </Modal>
    </>
  );
}

function Modal({ open, onClose, title, value, tone, action, children }: { open: boolean; onClose: () => void; title: string; value: string; tone: string; action: { href: string; label: string } | null; children: ReactNode }) {
  const reduce = useReducedMotion();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="ov-backdrop" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <motion.div
            className="ov-modal"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={(e) => e.stopPropagation()}
            style={{ ['--ov-tone' as string]: tone }}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.28, ease: EASE }}
          >
            <header className="ov-head">
              <div>
                <span className="ov-label">{title}</span>
                <b className="ov-value">{value}</b>
              </div>
              <button ref={closeRef} type="button" className="ov-close" onClick={onClose} aria-label="إغلاق">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </header>
            <div className="ov-body">{children}</div>
            {action && (
              <footer className="ov-foot">
                <button type="button" onClick={onClose}>إغلاق</button>
                <Link href={action.href} className="btn primary">{action.label}</Link>
              </footer>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={`ov-fact${tone ? ` ${tone}` : ''}`}>
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
}

function Ring({ value }: { value: number }) {
  const reduce = useReducedMotion();
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="ov-ring">
      <svg viewBox="0 0 100 100" width="120" height="120" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="10" />
        <motion.circle cx="50" cy="50" r={r} fill="none" stroke="var(--good)" strokeWidth="10" strokeLinecap="round" transform="rotate(-90 50 50)" strokeDasharray={c} initial={reduce ? false : { strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - value / 100) }} transition={{ duration: 0.8, ease: EASE }} />
      </svg>
      <b>{value}%</b>
    </div>
  );
}

'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import type { DoctorCampaignRow } from './DoctorCampaigns';
import { DateField, useDateFloor } from '../ui/DatePicker';

export interface ClinicEvent { kind: string; detail: any; at: string | null; byName: string | null }
export interface ClinicBooking {
  id: number; state: string; status: string; scheduledFor: string; leadName: string | null; caseName?: string | null; leadPhone: string | null; whatsappPhone?: string | null;
  serviceName: string | null; notes?: string | null; bookedByName: string | null; bookedAt?: string | null; campaignName?: string | null; fromCases?: boolean; events: ClinicEvent[];
  /** The case of this visit started its plan in the accounts (for a dental clinic: fitted the braces). */
  planStarted?: boolean;
}
export interface ClinicLead {
  id: number; name: string | null; phone: string | null; arrivedOn: string; serviceName: string | null; result: string;
  booking: { id: number; scheduledFor: string; state: string } | null;
}
export interface ClinicData {
  clinic: { name: string; city: string | null };
  /** The company is a dental clinic: the page adds «ركّب التقويم». */
  dental?: boolean;
  today: string;
  /** The first day the clinic has anything in the system: the date fields start there. */
  since?: string | null;
  generatedAt: string;
  leadDays?: number;
  leads?: ClinicLead[];
  bookings: ClinicBooking[];
  campaigns?: DoctorCampaignRow[];
  /** The days (lead arrival) the campaign results cover; null ends are open. */
  campaignRange?: { from: string | null; to: string | null };
}
/** The period the page asks the server's campaign results for; both null = everything. */
export interface CampaignWindow { from: string | null; to: string | null }

/** A booking's state as the clinic reads it, and what it means. */
export const STATES: Record<string, { label: string; hint: string }> = {
  pending: { label: 'بانتظار التأكيد', hint: 'لم تُجرَ مكالمة التذكير بعد' },
  confirmed: { label: 'مؤكد', hint: 'أكّد العميل أنه سيحضر' },
  moved: { label: 'أُجّل لموعد جديد', hint: 'طلب العميل موعدًا آخر، وهذا هو الموعد الجديد' },
  unreached: { label: 'لم يرد على التذكير', hint: 'اتصلنا به للتذكير ولم يرد' },
  overdue: { label: 'فات موعده', hint: 'مضى الموعد ولم يُسجَّل هل حضر أم لا' },
  attended: { label: 'حضر', hint: 'حضر وتم الكشف عليه' },
  no_show: { label: 'لم يحضر', hint: 'لم يحضر في موعده' },
  cancelled: { label: 'ملغى', hint: 'أُلغي الحجز' },
};
/** Not a booking state: the dental clinic's filter for the visits whose client fitted the braces (plan started). */
const BRACES = { key: 'braces', label: 'ركّب التقويم', hint: 'بدأ خطة العلاج وركّب التقويم' };
const EVENTS: Record<string, string> = {
  booked: 'حُجز',
  rescheduled: 'تغيّر الموعد',
  reminder_confirmed: 'أكّد الحضور في مكالمة التذكير',
  reminder_no_answer: 'لم يرد على مكالمة التذكير',
  reminder_cancelled: 'ألغى في مكالمة التذكير',
  reminder_rescheduled: 'طلب موعدًا آخر في مكالمة التذكير',
  reminder_message: 'أُرسلت له رسالة التذكير',
  case_renamed: 'عُدّل اسم الحالة',
  cancelled: 'أُلغي الحجز',
  examined: 'حضر وتم الكشف عليه',
  attended: 'حضر وتم الكشف عليه',
  no_show: 'لم يحضر',
  attendance_cleared: 'أُلغي تسجيل الحضور',
};
type Range = 'today' | 'week' | 'month' | 'upcoming' | 'past' | 'all' | 'custom';
const RANGES: [Range, string][] = [['today', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['upcoming', 'القادم كله'], ['past', 'السابقة'], ['all', 'الكل'], ['custom', 'من … إلى']];

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EASE = [0.23, 1, 0.32, 1] as const;
const dayOf = (s: string) => String(s).slice(0, 10);
function addDays(day: string, n: number) { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const nextMonth = (day: string) => { const [y, m] = day.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const weekday = (day: string) => DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
export const dayTitle = (day: string, today: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${day.slice(0, 4) !== today.slice(0, 4) ? ` ${day.slice(0, 4)}` : ''}`;
};
/** "16:30" of a Cairo wall time → "4:30 م"; a bare day (a visit typed in the accounts) has no hour. */
export function clock(s: string | null | undefined) {
  const t = String(s ?? '').slice(11, 16);
  if (!/^\d\d:\d\d$/.test(t)) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}
export const wallText = (s: string | null | undefined) => (s ? `${dayTitle(dayOf(s), dayOf(s))} ${clock(s)}`.trim() : '');
export const cairo = (iso: string | null) => (iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }).slice(0, 16) : '');
const wa = (p: string) => `https://wa.me/${p.replace(/\D/g, '').replace(/^0/, '20')}`;
const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');
const countWord = (n: number) => (n === 1 ? 'حجز واحد' : n === 2 ? 'حجزان' : n <= 10 ? `${n} حجوزات` : `${n} حجزًا`);

export function eventText(e: ClinicEvent) {
  let text = EVENTS[e.kind] ?? e.kind;
  if ((e.kind === 'rescheduled' || e.kind === 'reminder_rescheduled') && e.detail?.to) text += `: من ${wallText(e.detail.from)} إلى ${wallText(e.detail.to)}`;
  else if (e.kind === 'booked' && e.detail?.scheduledFor) text += ` على ${wallText(e.detail.scheduledFor)}`;
  return text;
}

/**
 * صفحة العيادة: the clinic's bookings, day by day, as simple as the original page. Five numbers on top (today, tomorrow,
 * the coming week, waiting for confirmation, passed with no result), the range and a search, the states as filters, then
 * each day's bookings with the time, the client, the service, the number and the booking's story. The same page in the
 * dashboard (صفحات العيادات) and behind the clinic's password.
 */
export function ClinicBoard({ data, onRefresh, busy, onWindow }: { data: ClinicData; onRefresh?: () => void; busy?: boolean; onWindow?: (w: CampaignWindow) => void }) {
  const reduce = useReducedMotion();
  const [range, setRange] = useState<Range>('week');
  const [from, setFrom] = useState(() => addDays(data.today, -1));
  const [to, setTo] = useState(() => data.today);
  const since = data.since ?? undefined;
  useDateFloor(since, from, setFrom);
  useDateFloor(since, to, setTo);
  const [state, setState] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const today = data.today;
  const all = data.bookings;
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = addDays(`${nextMonth(today)}-01`, -1);
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;

  // The campaign results follow the period: the days the leads arrived (the past side of it), fetched from the server.
  const win: CampaignWindow =
    range === 'today' ? { from: today, to: today }
      : range === 'week' ? { from: addDays(today, -6), to: today }
        : range === 'month' ? { from: monthStart, to: today }
          : range === 'custom' ? { from: lo, to: hi }
            : { from: null, to: null };
  useEffect(() => { onWindow?.(win); }, [win.from, win.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const winLabel = !win.from ? 'منذ البداية' : win.from === win.to ? (win.from === today ? 'اليوم' : dayTitle(win.from, today)) : `من ${dayTitle(win.from, today)} إلى ${dayTitle(win.to ?? today, today)}`;

  const tiles = useMemo(() => {
    const live = all.filter((b) => b.state !== 'cancelled');
    const on = (d: string) => live.filter((b) => dayOf(b.scheduledFor) === d).length;
    const week = live.filter((b) => dayOf(b.scheduledFor) >= today && dayOf(b.scheduledFor) < addDays(today, 7)).length;
    return [
      { key: 'today', n: on(today), label: 'حجوزات اليوم', tone: 'green' },
      { key: 'tomorrow', n: on(addDays(today, 1)), label: 'غدًا', tone: 'amber' },
      { key: 'week', n: week, label: 'الأسبوع القادم', tone: 'blue' },
      { key: 'pending', n: all.filter((b) => b.state === 'pending' && dayOf(b.scheduledFor) >= today).length, label: 'بانتظار التأكيد', tone: 'amber' },
      { key: 'overdue', n: all.filter((b) => b.state === 'overdue').length, label: 'فات موعده بلا نتيجة', tone: 'red' },
    ];
  }, [all, today]);

  function tile(key: string) {
    if (key === 'today') { setRange('today'); setState(null); }
    else if (key === 'tomorrow' || key === 'week') { setRange('week'); setState(null); }
    else if (key === 'pending') { setRange('upcoming'); setState('pending'); }
    else { setRange('past'); setState('overdue'); }
  }

  const visible = useMemo(() => {
    const inRange = (b: ClinicBooking) => {
      const d = dayOf(b.scheduledFor);
      if (range === 'today') return d === today;
      if (range === 'week') return d >= today && d < addDays(today, 7);
      if (range === 'month') return d >= monthStart && d <= monthEnd;
      if (range === 'custom') return d >= lo && d <= hi;
      if (range === 'upcoming') return d >= today;
      if (range === 'past') return d < today;
      return true;
    };
    const term = q.trim();
    const qd = digits(term);
    const matches = (b: ClinicBooking) =>
      !term ||
      [b.caseName, b.leadName, b.serviceName, b.notes].filter(Boolean).join(' ').includes(term) ||
      (qd.length >= 3 && (digits(b.leadPhone).includes(qd) || digits(b.whatsappPhone).includes(qd)));
    return all.filter((b) => inRange(b) && matches(b));
  }, [all, range, q, today, monthStart, monthEnd, lo, hi]);

  const counts: Record<string, number> = {};
  for (const b of visible) counts[b.state] = (counts[b.state] ?? 0) + 1;
  const braces = visible.filter((b) => b.planStarted).length;
  const shown = visible.filter((b) => !state || (state === BRACES.key ? b.planStarted : b.state === state));
  // the coming days read forwards (the next visit first); the past reads backwards
  const forwards = range !== 'past' && range !== 'all' && range !== 'custom';
  const ordered = [...shown].sort((a, b) => (forwards ? 1 : -1) * a.scheduledFor.localeCompare(b.scheduledFor) || a.id - b.id);
  const days: { day: string; list: ClinicBooking[] }[] = [];
  for (const b of ordered) {
    const d = dayOf(b.scheduledFor);
    if (days[days.length - 1]?.day !== d) days.push({ day: d, list: [] });
    days[days.length - 1].list.push(b);
  }
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const camps = data.campaigns ?? [];
  const sum = camps.reduce((a, c) => ({ leads: a.leads + c.leads, booked: a.booked + c.booked, examined: a.examined + c.examined, noShow: a.noShow + c.noShow, plans: a.plans + c.plans }), { leads: 0, booked: 0, examined: 0, noShow: 0, plans: 0 });
  const share = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const maxLeads = Math.max(1, ...camps.map((c) => c.leads));

  return (
    <div className="kc" dir="rtl">
      <header className="kc-head">
        <div className="kc-id">
          <span className="kc-mono" aria-hidden="true">{data.clinic.name.trim()[0] ?? '؟'}</span>
          <div>
            <h2>{data.clinic.name}</h2>
            <p>{data.clinic.city ? `${data.clinic.city} · ` : ''}حجوزات العيادة</p>
          </div>
        </div>
        <div className="kc-live">
          <span><i aria-hidden="true" />محدّث {clock(cairo(data.generatedAt))}</span>
          {onRefresh && (
            <button type="button" className="kc-icon" onClick={onRefresh} disabled={busy} aria-label="تحديث" title="تحديث">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={busy ? 'kc-spin' : undefined} aria-hidden="true">
                <path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" />
              </svg>
            </button>
          )}
        </div>
      </header>

      <div className="kc-stats" role="group" aria-label="ملخص الحجوزات">
        {tiles.map((t) => (
          <button key={t.key} type="button" className={`kc-stat t-${t.tone}`} onClick={() => tile(t.key)}>
            <b>{t.n}</b>
            <span><i aria-hidden="true" />{t.label}</span>
          </button>
        ))}
      </div>

      <div className="kc-tools">
        <div className="kc-seg" role="tablist" aria-label="الفترة">
          {RANGES.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? 'on' : undefined} onClick={() => setRange(k)}>
              {range === k && <motion.span layoutId="kc-seg" className="kc-seg-pill" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }} />}
              <span className="kc-seg-txt">{label}</span>
            </button>
          ))}
        </div>
        <label className="kc-search">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو الرقم" aria-label="بحث في الحجوزات" />
        </label>
      </div>

      {range === 'custom' && (
        <div className="kc-range">
          <span className="kc-range-f">من <DateField value={from} min={since} max={to} onChange={(v) => v && setFrom(v)} aria-label="من" /></span>
          <span className="kc-range-f">إلى <DateField value={to} min={from} onChange={(v) => v && setTo(v)} aria-label="إلى" /></span>
          <button type="button" className="kc-link" onClick={() => { setFrom(addDays(today, -1)); setTo(today); }}>من أمس إلى اليوم</button>
        </div>
      )}

      {(data.dental || Object.keys(STATES).some((k) => counts[k] || state === k)) && (
        <div className="kc-chips">
          {Object.entries(STATES).map(([k, s]) =>
            counts[k] || state === k ? (
              <button key={k} type="button" title={s.hint} className={`kc-chip s-${k}${state === k ? ' on' : ''}`} aria-pressed={state === k} onClick={() => setState(state === k ? null : k)}>
                <i aria-hidden="true" />{s.label}<b>{counts[k] ?? 0}</b>
              </button>
            ) : null,
          )}
          {data.dental && (
            <button type="button" title={BRACES.hint} className={`kc-chip s-braces${state === BRACES.key ? ' on' : ''}`} aria-pressed={state === BRACES.key} onClick={() => setState(state === BRACES.key ? null : BRACES.key)}>
              <i aria-hidden="true" />{BRACES.label}<b>{braces}</b>
            </button>
          )}
        </div>
      )}

      <div className="kc-main">
        <div className="kc-book">
          {days.length === 0 ? (
            <div className="kc-empty">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
              <b>لا توجد حجوزات في هذه الفترة</b>
              <span>{q.trim() ? 'جرّب اسمًا أو رقمًا آخر' : 'تظهر الحجوزات هنا تلقائيًا فور تسجيلها'}</span>
            </div>
          ) : (
            days.map(({ day, list }) => (
              <section key={day} className={`kc-day${day === today ? ' today' : ''}`}>
                <h3>
                  <span>{dayTitle(day, today)}</span>
                  {day === today && <em>اليوم</em>}
                  <small>{countWord(list.length)}</small>
                </h3>
                <ol className="kc-slots">
                  {list.map((b) => {
                    const st = STATES[b.state] ?? STATES.pending;
                    const caseName = (b.caseName ?? '').trim();
                    const phone = b.leadPhone || b.whatsappPhone || null;
                    const isOpen = open.has(b.id);
                    return (
                      <li key={b.id} className={`kc-slot s-${b.state}`}>
                        <time className="kc-time">{clock(b.scheduledFor) || '—'}</time>
                        <div className="kc-card">
                          <div className="kc-top">
                            <div className="kc-who">
                              <h4>{caseName || b.leadName || 'بدون اسم'}</h4>
                              {caseName && b.leadName && caseName !== b.leadName && <span>العميل: {b.leadName}</span>}
                            </div>
                            <span className="kc-state" title={st.hint}><i aria-hidden="true" />{st.label}</span>
                          </div>
                          <div className="kc-meta">
                            {b.serviceName && <span>{b.serviceName}</span>}
                            {b.fromCases && <span>مسجّلة في الحالات</span>}
                            {data.dental && b.planStarted && <span className="kc-braces">{BRACES.label}</span>}
                            {phone && <a href={`tel:${digits(phone)}`} dir="ltr">{phone}</a>}
                            {phone && <a className="kc-wa" href={wa(b.whatsappPhone || phone)} target="_blank" rel="noreferrer">واتساب</a>}
                          </div>
                          {b.notes && <p className="kc-note">{b.notes}</p>}
                          {b.events.length > 0 && (
                            <>
                              <button type="button" className="kc-link" aria-expanded={isOpen} onClick={() => toggle(b.id)}>
                                {isOpen ? 'إخفاء التفاصيل' : `التفاصيل (${b.events.length})`}
                              </button>
                              <AnimatePresence initial={false}>
                                {isOpen && (
                                  <motion.ul
                                    className="kc-story"
                                    initial={reduce ? false : { opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: 'auto' }}
                                    exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                    transition={{ duration: 0.22, ease: EASE }}
                                  >
                                    {b.events.map((e, i) => (
                                      <li key={i}>
                                        <b>{eventText(e)}</b>
                                        <small>{wallText(cairo(e.at))}{e.byName ? ` · ${e.byName}` : ''}</small>
                                      </li>
                                    ))}
                                  </motion.ul>
                                )}
                              </AnimatePresence>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))
          )}
        </div>

        {data.campaigns && (
          <aside className="kc-camps" aria-label="نتائج الحملات">
            <header>
              <h3>نتائج الحملات</h3>
              <small>{winLabel}</small>
            </header>
            <div className="kc-funnel">
              <div><b>{sum.leads}</b><span>ليد</span></div>
              <div><b>{sum.booked}</b><span>حجزوا ({share(sum.booked, sum.leads)}%)</span></div>
              <div><b>{sum.examined}</b><span>تم الكشف ({share(sum.examined, sum.booked)}%)</span></div>
            </div>
            {camps.length === 0 ? (
              <p className="kc-muted">لم تصل ليدز من الحملات في هذه الفترة.</p>
            ) : (
              <ul className="kc-camp-list">
                {camps.map((c) => (
                  <li key={c.campaignId}>
                    <div className="kc-camp-name"><b>{c.name}</b><span>{c.leads} ليد</span></div>
                    <div className="kc-bar" aria-hidden="true"><span style={{ width: `${(c.leads / maxLeads) * 100}%` }} /></div>
                    <div className="kc-camp-nums">
                      <span>حجزوا <b>{c.booked}</b></span>
                      <span>تم الكشف <b>{c.examined}</b></span>
                      <span>لم يحضروا <b>{c.noShow}</b></span>
                      {c.plans > 0 && <span>بدأوا الخطة <b>{c.plans}</b></span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>

      <p className="kc-foot">تتحدّث هذه الصفحة تلقائيًا كل دقيقة.</p>
    </div>
  );
}

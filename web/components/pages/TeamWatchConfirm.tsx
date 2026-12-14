'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Select } from '../ui/Select';
import { ModalShell } from '../ui/ModalShell';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import { cairo, clock, dayTitle, eventText, wallText, type ClinicEvent } from './ClinicBoard';

/**
 * A visit still awaiting confirmation (no reminder outcome yet), with who holds it and its story: the booking's events,
 * the phone's calls to the client since it was booked, and the notes (GET /team-watch, team-watch.service.ts).
 */
export interface PendingBooking {
  bookingId: number; leadId: number; name: string; leadName: string | null; phone: string | null; whatsappPhone: string | null;
  visitAt: string; day: string; noShow: boolean; doctorId: number | null; doctorName: string | null; serviceName: string | null; bookedByName: string | null;
  holderId: string | null; holderName: string | null; holderLive: boolean;
  calls: number; answered: number; lastCallAt: string | null; lastCallBy: string | null;
  callLog: { at: string | null; seconds: number; by: string | null; note: string | null }[];
  reminderAt: string | null; noAnswers: number;
  bookingNotes: string | null; leadNotes: string | null; leadNotesAt: string | null; events: ClinicEvent[];
}

type View = 'pending' | 'missed';
const times = (n: number) => (n === 1 ? 'مرة واحدة' : n === 2 ? 'مرتين' : `${n} مرات`);
const countWord = (n: number) => (n === 1 ? 'حجز واحد' : n === 2 ? 'حجزان' : n <= 10 ? `${n} حجوزات` : `${n} حجزًا`);
const wa = (p: string) => `https://wa.me/${p.replace(/\D/g, '').replace(/^0/, '20')}`;
const secs = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} د ${s % 60 ? `${s % 60} ث` : ''}`.trim() : `${s} ث`);

/** What was tried on a booking since it was made, as one short line and a tone. */
function tried(b: PendingBooking, missed: boolean): { tone: 'bad' | 'warn' | 'ok'; icon: string; text: string } {
  if (b.calls > 0) {
    const last = `آخرها ${wallText(b.lastCallAt)}${b.lastCallBy ? ` من ${b.lastCallBy}` : ''}`;
    return b.answered
      ? { tone: 'ok', icon: 'phone_in_talk', text: `اتصل ${times(b.calls)} وردّ · ${last}` }
      : { tone: 'warn', icon: 'phone_missed', text: `اتصل ${times(b.calls)} ولم يرد · ${last}` };
  }
  if (b.reminderAt || b.noAnswers) return { tone: 'warn', icon: 'phone_missed', text: 'سُجّلت محاولة تذكير دون مكالمة من الهاتف' };
  return { tone: 'bad', icon: 'phone_disabled', text: missed ? 'لم يتصل به أحد قبل الموعد' : 'لم يتصل به أحد بعد' };
}

/** The booking's whole story in time order: its events and the phone's calls, each with who and when. */
function storyOf(b: PendingBooking) {
  const items: { at: string; text: string; by: string | null; note?: string | null; tone?: string }[] = [];
  for (const e of b.events) items.push({ at: cairo(e.at), text: eventText(e), by: e.byName });
  for (const c of b.callLog) if (c.at) items.push({ at: c.at, text: c.seconds > 0 ? `اتصال بالعميل وردّ (${secs(c.seconds)})` : 'اتصال بالعميل ولم يرد', by: c.by, note: c.note, tone: c.seconds > 0 ? 'ok' : 'warn' });
  return items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * The confirmation of visits on the team watch, in the clinic page's look: today's visits still awaiting confirmation,
 * and those whose time passed while awaiting it, day by day, each filterable by unit and by the rep holding it (stopped
 * staff get no chip). A booking opens a window with all of it: who holds it, what was tried, the notes and its story.
 */
export function TeamWatchConfirm({ day, pending, missed, multiDay }: { day: string; pending: PendingBooking[]; missed: PendingBooking[]; multiDay: boolean }) {
  const t = useTerms();
  const [view, setView] = useState<View | null>(missed.length ? 'missed' : null);
  const [doctor, setDoctor] = useState('');
  const [holder, setHolder] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const list = view === 'missed' ? missed : view === 'pending' ? pending : [];

  const doctors = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of list) m.set(String(b.doctorId ?? ''), b.doctorName ?? `بدون ${t.unit}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [list, t.unit]);
  const byDoctor = list.filter((b) => !doctor || String(b.doctorId ?? '') === doctor);
  const holders = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const b of byDoctor) if (b.holderId && b.holderLive) { const h = m.get(b.holderId) ?? { name: b.holderName ?? '—', n: 0 }; h.n++; m.set(b.holderId, h); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name, 'ar'));
  }, [byDoctor]);
  const rows = byDoctor.filter((b) => !holder || b.holderId === holder);
  const days = useMemo(() => {
    const m = new Map<string, PendingBooking[]>();
    for (const b of rows) m.set(b.day, [...(m.get(b.day) ?? []), b]);
    return [...m.entries()];
  }, [rows]);
  const opened = openId == null ? null : list.find((b) => b.bookingId === openId) ?? null;
  const isMissed = view === 'missed';
  const stateOf = (b: PendingBooking) => (isMissed ? { cls: 'overdue', label: b.noShow ? 'لم يحضر دون تأكيد' : 'فات موعده دون تأكيد' } : { cls: 'pending', label: 'بانتظار التأكيد' });

  const pick = (v: View) => { setView(view === v ? null : v); setDoctor(''); setHolder(''); };
  const tile = (v: View, icon: string, n: number, label: string, sub: string, zeroText: string) => (
    <button type="button" className={`twc-tile ${v}${view === v ? ' on' : ''}${n ? '' : ' zero'}`} aria-expanded={view === v} disabled={!n} onClick={() => pick(v)}>
      <span className="twc-tile-top">
        <span className="material-symbols-outlined twc-icon" aria-hidden="true">{n ? icon : 'check_circle'}</span>
        <span className="twc-tile-label">{label}</span>
      </span>
      <span className="twc-n">{n}<small>{n <= 1 ? 'حجز' : n === 2 ? 'حجزان' : n <= 10 ? 'حجوزات' : 'حجزًا'}</small></span>
      <span className="twc-tile-sub">{n ? sub : zeroText}</span>
      {n > 0 && <span className="twc-cta">{view === v ? 'إخفاء القائمة' : 'عرض القائمة'}<span className="material-symbols-outlined" aria-hidden="true">{view === v ? 'expand_less' : 'expand_more'}</span></span>}
    </button>
  );

  return (
    <section className="card ops-card twc">
      <h3>تأكيد المواعيد</h3>
      <div className="twc-tiles">
        {tile('pending', 'pending_actions', pending.length, 'بانتظار التأكيد اليوم', `مواعيد اليوم (${day.slice(5)}) ولم تُسجَّل نتيجة تذكيرها بعد`, 'كل مواعيد اليوم القادمة سُجّلت نتيجة تذكيرها.')}
        {tile('missed', 'event_busy', missed.length, 'فات موعدها دون تأكيد', multiDay ? 'مرّ وقت الموعد في الفترة المختارة دون تأكيد' : 'مرّ وقت الموعد دون تأكيد ولا تأجيل', 'لا يوجد موعد مرّ دون تأكيد.')}
      </div>

      {view && (
        <div className="twc-panel">
          <div className="twc-filters">
            <Select value={doctor} onChange={(e) => { setDoctor(e.target.value); setHolder(''); }} aria-label={t.unit}>
              <option value="">كل {t.units}</option>
              {doctors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
            <div className="twc-chips" role="group" aria-label={`موظف ${t.rep}`}>
              <button type="button" className={`twc-chip${!holder ? ' on' : ''}`} aria-pressed={!holder} onClick={() => setHolder('')}>الكل <b>{byDoctor.length}</b></button>
              {holders.map(([id, h]) => (
                <button key={id} type="button" className={`twc-chip${holder === id ? ' on' : ''}`} aria-pressed={holder === id} onClick={() => setHolder(holder === id ? '' : id)}>{h.name} <b>{h.n}</b></button>
              ))}
            </div>
          </div>

          <div className="kc twc-book">
            {days.map(([d, items]) => (
              <section key={d} className={`kc-day${d === day ? ' today' : ''}`}>
                <h3><span>{dayTitle(d, day)}</span>{d === day && <em>اليوم</em>}<small>{countWord(items.length)}</small></h3>
                <ol className="kc-slots">
                  {items.map((b) => {
                    const st = stateOf(b);
                    const tr = tried(b, isMissed);
                    return (
                      <li key={b.bookingId} className={`kc-slot s-${st.cls}`}>
                        <time className="kc-time">{clock(b.visitAt) || '—'}</time>
                        <div className="kc-card twc-card" role="button" tabIndex={0} onClick={() => setOpenId(b.bookingId)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(b.bookingId); } }}>
                          <div className="kc-top">
                            <div className="kc-who">
                              <h4>{b.name || 'بدون اسم'}</h4>
                              {b.leadName && <span>{t.client}: {b.leadName}</span>}
                            </div>
                            <span className="kc-state"><i aria-hidden="true" />{st.label}</span>
                          </div>
                          <div className="kc-meta" onClick={(e) => e.stopPropagation()}>
                            {b.doctorName && <span>{b.doctorName}</span>}
                            {b.serviceName && <span>{b.serviceName}</span>}
                            {b.phone && <a href={`tel:${b.phone.replace(/\D/g, '')}`} dir="ltr">{b.phone}</a>}
                            {(b.whatsappPhone || b.phone) && <a className="kc-wa" href={wa((b.whatsappPhone || b.phone)!)} target="_blank" rel="noreferrer">واتساب</a>}
                          </div>
                          <div className="twc-line">
                            <span className="twc-holder">
                              {b.holderName ? <><i aria-hidden="true">{b.holderName.trim().charAt(0)}</i>{b.holderName}{!b.holderLive && <small> (متوقف)</small>}</> : <span className="hint">لا يوجد موظف ماسك له</span>}
                            </span>
                            <span className={`twc-status s-${tr.tone}`}><span className="material-symbols-outlined" aria-hidden="true">{tr.icon}</span>{tr.text}</span>
                          </div>
                          <span className="kc-link">التفاصيل</span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
            {days.length === 0 && <p className="twc-empty"><span className="material-symbols-outlined" aria-hidden="true">task_alt</span>لا شيء مع هذا الاختيار.</p>}
          </div>
        </div>
      )}

      {opened && <BookingWindow b={opened} state={stateOf(opened)} missed={isMissed} onClose={() => setOpenId(null)} />}
    </section>
  );
}

/** Everything about one booking: when and with whom, who holds it, what was tried, the notes and its story. */
function BookingWindow({ b, state, missed, onClose }: { b: PendingBooking; state: { cls: string; label: string }; missed: boolean; onClose: () => void }) {
  const t = useTerms();
  const tr = tried(b, missed);
  const story = storyOf(b);
  const notes = [
    ...b.callLog.filter((c) => c.note).map((c) => ({ label: `على مكالمة ${wallText(c.at)}${c.by ? ` · ${c.by}` : ''}`, text: c.note! })),
    ...(b.bookingNotes ? [{ label: 'ملاحظات الحجز', text: b.bookingNotes }] : []),
    ...(b.leadNotes ? [{ label: `ملاحظات ${withAl(t.client)}${b.leadNotesAt ? ` · ${wallText(b.leadNotesAt)}` : ''}`, text: b.leadNotes }] : []),
  ];
  const phone = b.phone || b.whatsappPhone;
  return (
    <ModalShell title={b.name || 'بدون اسم'} onClose={onClose}>
      <div className="kc twc-modal">
        <div className={`twc-m-head s-${state.cls}`}>
          <span className="kc-state"><i aria-hidden="true" />{state.label}</span>
          <span className="twc-m-when">{wallText(b.visitAt)}</span>
        </div>
        {b.leadName && <p className="twc-m-sub">{t.client}: {b.leadName}</p>}

        <dl className="twc-m-grid">
          <div><dt>الهاتف</dt><dd>{phone ? <><a href={`tel:${phone.replace(/\D/g, '')}`} dir="ltr">{phone}</a> · <a className="kc-wa" href={wa(b.whatsappPhone || phone)} target="_blank" rel="noreferrer">واتساب</a></> : '—'}</dd></div>
          <div><dt>{t.unit}</dt><dd>{b.doctorName ?? '—'}</dd></div>
          {b.serviceName && <div><dt>{t.service}</dt><dd>{b.serviceName}</dd></div>}
          <div><dt>الموظف الماسك</dt><dd>{b.holderName ? `${b.holderName}${b.holderLive ? '' : ' (متوقف)'}` : 'لا أحد'}</dd></div>
          {b.bookedByName && <div><dt>حجزه</dt><dd>{b.bookedByName}</dd></div>}
        </dl>

        <div className="twc-m-tried">
          <span className={`twc-status s-${tr.tone}`}><span className="material-symbols-outlined" aria-hidden="true">{tr.icon}</span>{tr.text}</span>
          {b.noAnswers > 0 && <span className="twc-status s-warn">لم يرد على التذكير {times(b.noAnswers)}</span>}
        </div>

        <h4 className="twc-m-h">الملاحظات</h4>
        {notes.length ? (
          <ul className="twc-m-notes">{notes.map((n, i) => <li key={i}><small>{n.label}</small>{n.text}</li>)}</ul>
        ) : <p className="twc-m-none">لا توجد ملاحظات.</p>}

        <h4 className="twc-m-h">سجل الحجز</h4>
        {story.length ? (
          <ul className="kc-story">
            {story.map((s, i) => (
              <li key={i} className={s.tone ? `twc-s-${s.tone}` : undefined}>
                <b>{s.text}</b>
                {s.note && <span className="twc-s-note">{s.note}</span>}
                <small>{wallText(s.at)}{s.by ? ` · ${s.by}` : ''}</small>
              </li>
            ))}
          </ul>
        ) : <p className="twc-m-none">لا يوجد شيء مسجّل.</p>}

        <div className="modal-actions">
          <Link className="btn primary" href={`/leads/${b.leadId}`}>فتح ملف {withAl(t.client)}</Link>
          <button type="button" onClick={onClose}>إغلاق</button>
        </div>
      </div>
    </ModalShell>
  );
}

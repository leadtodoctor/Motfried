'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { splitWall } from '../../lib/bookings';
import { Select } from '../ui/Select';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';

/** A visit today whose reminder call has no outcome yet (the clinic page's «بانتظار التأكيد»), and who holds it. */
export interface PendingBooking { bookingId: number; leadId: number; name: string; phone: string | null; visitAt: string; doctorId: number | null; doctorName: string | null; holderId: string | null; holderName: string | null; holderLive: boolean }
/** A visit whose time passed while it still awaited confirmation, and what was tried on it before. */
export interface MissedPending extends PendingBooking {
  day: string; noShow: boolean; calls: number; answered: number; lastCallAt: string | null; lastCallBy: string | null;
  reminderAt: string | null; noAnswers: number; reminderResults: { at: string | null; outcome: string; by: string | null }[];
  bookingNotes: string | null; leadNotes: string | null; leadNotesAt: string | null; callNotes: { at: string | null; by: string | null; text: string }[];
}

type View = 'pending' | 'missed';
const stampTime = (s: string | null | undefined) => (s ? `${splitWall(s).date.slice(5)} ${splitWall(s).time}` : '—');
const times = (n: number) => (n === 1 ? 'مرة واحدة' : n === 2 ? 'مرتين' : `${n} مرات`);

/** What was tried on a missed visit before its time, as one short line and a tone. */
function tried(b: MissedPending): { tone: 'bad' | 'warn' | 'ok'; text: string } {
  if (b.calls > 0) {
    const last = `آخرها ${stampTime(b.lastCallAt)}${b.lastCallBy ? ` من ${b.lastCallBy}` : ''}`;
    return b.answered
      ? { tone: 'ok', text: `اتصل ${times(b.calls)} وردّ ${b.answered === 1 ? 'مرة' : `${b.answered} مرات`} · ${last}` }
      : { tone: 'warn', text: `اتصل ${times(b.calls)} ولم يرد · ${last}` };
  }
  if (b.reminderResults.length || b.reminderAt) return { tone: 'warn', text: 'سُجّلت محاولة تذكير دون مكالمة من الهاتف' };
  return { tone: 'bad', text: 'لم يتصل به أحد قبل الموعد' };
}

/**
 * The confirmation of visits on the team watch: today's visits still awaiting confirmation, and those whose time passed
 * while awaiting it, each filterable by unit and by the rep holding it. Stopped staff get no chip of their own.
 */
export function TeamWatchConfirm({ day, pending, missed, multiDay }: { day: string; pending: PendingBooking[]; missed: MissedPending[]; multiDay: boolean }) {
  const t = useTerms();
  const [view, setView] = useState<View | null>(missed.length ? 'missed' : null);
  const [doctor, setDoctor] = useState('');
  const [holder, setHolder] = useState('');
  const list: PendingBooking[] = view === 'missed' ? missed : view === 'pending' ? pending : [];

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

  const pick = (v: View) => { setView(view === v ? null : v); setDoctor(''); setHolder(''); };
  const tile = (v: View, icon: string, n: number, label: string, sub: string, zeroText: string) => (
    <button type="button" className={`twc-tile ${v}${view === v ? ' on' : ''}${n ? '' : ' zero'}`} aria-expanded={view === v} disabled={!n} onClick={() => pick(v)}>
      <span className="twc-tile-top">
        <span className="material-symbols-outlined twc-icon" aria-hidden="true">{n ? icon : 'check_circle'}</span>
        <span className="twc-tile-label">{label}</span>
      </span>
      <span className="twc-n">{n}<small>{n <= 1 ? 'حجز' : n === 2 ? 'حجزان' : n <= 10 && n > 2 ? 'حجوزات' : 'حجزًا'}</small></span>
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

          {rows.length === 0 ? (
            <p className="twc-empty"><span className="material-symbols-outlined" aria-hidden="true">task_alt</span>{view === 'pending' ? `لا توجد ${t.bookings} بانتظار التأكيد اليوم.` : 'لا توجد مواعيد فاتت دون تأكيد.'}</p>
          ) : (
            <ul className="twc-list">
              {rows.map((b) => {
                const v = splitWall(b.visitAt);
                const m = view === 'missed' ? (b as MissedPending) : null;
                const tr = m ? tried(m) : null;
                const notes = m ? [
                  ...m.callNotes.map((n) => ({ k: `c${n.at}`, label: `مكالمة ${stampTime(n.at)}${n.by ? ` · ${n.by}` : ''}`, text: n.text })),
                  ...(m.bookingNotes ? [{ k: 'b', label: 'الحجز', text: m.bookingNotes }] : []),
                  ...(m.leadNotes ? [{ k: 'l', label: `${withAl(t.client)}${m.leadNotesAt ? ` · ${stampTime(m.leadNotesAt)}` : ''}`, text: m.leadNotes }] : []),
                ] : [];
                return (
                  <li key={b.bookingId} className={`twc-row${tr ? ` t-${tr.tone}` : ''}`}>
                    <div className="twc-time">
                      <b>{v.time}</b>
                      {(m || multiDay) && <small>{v.weekday} {v.date.slice(5)}</small>}
                    </div>
                    <div className="twc-who">
                      <Link href={`/leads/${b.leadId}`}>{b.name}</Link>
                      {b.phone && <a className="twc-phone" href={`tel:${b.phone}`} dir="ltr">{b.phone}</a>}
                    </div>
                    <div className="twc-doc"><span className="twc-k">{t.unit}</span>{b.doctorName ?? '—'}</div>
                    <div className="twc-holder">
                      <span className="twc-k">الماسك</span>
                      {b.holderName ? <span className="twc-person"><i aria-hidden="true">{b.holderName.trim().charAt(0)}</i>{b.holderName}{!b.holderLive && <small> (متوقف)</small>}</span> : <span className="hint">غير مسحوب</span>}
                    </div>
                    {m && tr && (
                      <div className="twc-detail">
                        <span className={`twc-status s-${tr.tone}`}><span className="material-symbols-outlined" aria-hidden="true">{tr.tone === 'bad' ? 'phone_disabled' : tr.tone === 'warn' ? 'phone_missed' : 'phone_in_talk'}</span>{tr.text}</span>
                        {m.noAnswers > 0 && <span className="twc-status s-warn">لم يرد على التذكير {times(m.noAnswers)}</span>}
                        {m.noShow && <span className="twc-status s-bad">سُجّل أنه لم يحضر</span>}
                        {notes.length > 0 ? (
                          <ul className="twc-notes">{notes.map((n) => <li key={n.k}><span>{n.label}</span>{n.text}</li>)}</ul>
                        ) : <span className="twc-nonote">لا توجد ملاحظات</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

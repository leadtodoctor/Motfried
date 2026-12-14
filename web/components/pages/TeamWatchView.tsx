'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { splitWall } from '../../lib/bookings';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';

/** GET /team-watch (backend features/reports/team-watch.service.ts). */
interface SpeedRow { doctorId: number | null; doctorName: string; leads: number; contacted: number; avgMinutes: number | null; medianMinutes: number | null; withinLimit: number; withinLimitPct: number; waiting: number }
interface Person { key: string; kind: 'rep' | 'account_manager'; name: string | null; byType: Record<string, number>; total: number; calls: number }
interface Blame { kind: 'rep' | 'account_manager'; ids: string[]; name: string | null; rank?: string | null; reason?: string; backups?: string[]; absent?: string[] }
interface WLead { id: number; name: string; phone: string | null; bookingId?: number; arrivedAt?: string; claimedAt?: string | null; contactAt?: string | null; contactBy?: string | null; waitedMinutes?: number | null; callsToday?: number; attempts?: number; whatsappAt?: string | null; visitAt?: string }
interface Warning { type: string; label: string; day: string; doctorId: number | null; doctorName: string | null; blame: Blame; count: number; leads: WLead[] }
/** A visit today whose reminder call has no outcome yet (the clinic page's «بانتظار التأكيد»), and who holds it. */
interface PendingBooking { bookingId: number; leadId: number; name: string; phone: string | null; visitAt: string; doctorId: number | null; doctorName: string | null; holderId: string | null; holderName: string | null; holderLive: boolean }
/** A visit whose time passed while it still awaited confirmation, and what was tried on it before. */
interface MissedPending extends PendingBooking {
  day: string; noShow: boolean; calls: number; answered: number; lastCallAt: string | null; lastCallBy: string | null;
  reminderAt: string | null; noAnswers: number; reminderResults: { at: string | null; outcome: string; by: string | null }[];
  bookingNotes: string | null; leadNotes: string | null; leadNotesAt: string | null; callNotes: { at: string | null; by: string | null; text: string }[];
}
interface Data {
  from: string; to: string; hours: { open: number; close: number }; pickupLimitMinutes: number; maxDays: number;
  days: { day: string; weeklyOff: boolean; endOfDayPending: boolean }[]; types: Record<string, string>;
  speed: { doctors: SpeedRow[]; total: SpeedRow }; people: Person[]; warnings: Warning[];
  pendingToday?: { day: string; bookings: PendingBooking[] };
  missedPending?: MissedPending[];
}

const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const WEEKDAY = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const weekday = (day: string) => WEEKDAY[new Date(`${day}T12:00:00Z`).getUTCDay()];
export function twMinutes(m: number | null | undefined): string {
  if (m == null) return '—';
  if (m < 60) return `${m} د`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} س ${r} د` : `${h} س`;
}
const time = (s: string | null | undefined) => (s ? `${splitWall(s).date.slice(5)} ${splitWall(s).time}` : '—');
const personKeys = (w: Warning) => (w.blame.kind === 'rep' ? w.blame.ids.map((id) => `rep:${id}`) : [`am:${w.blame.name || ''}`]);
const personName = (p: Pick<Person, 'kind' | 'name'>) => (p.kind === 'account_manager' ? `مسؤول الحساب${p.name ? `: ${p.name}` : ''}` : p.name ?? '—');

/** The sentence a warning says: who, what the rule asked of them, how many, which unit. Formal Arabic. */
export function twSentence(w: Warning, words: { unit: string } = { unit: 'الوحدة' }): string {
  const b = w.blame; const n = w.count;
  const leads = n === 1 ? 'عميل واحد' : n === 2 ? 'عميلان' : `${n} عملاء`;
  const bookings = n === 1 ? 'حجز واحد' : n === 2 ? 'حجزان' : `${n} حجوزات`;
  const doc = w.doctorName || words.unit;
  if (b.kind === 'account_manager') {
    const why = b.reason === 'all_absent' ? `كل المربوطين على ${doc} (${(b.absent ?? []).join('، ')}) كانوا غائبين ولم يُربط أحد بدلًا منهم` : `لا يوجد موظف مربوط على ${doc}`;
    const what = w.type === 'day2_calls' ? `${leads} كان عليهم مكالمات اليوم الثاني ولم يسحبهم أحد` : `${leads} انتظروا أكثر من ساعتين دون أن يتصل بهم أحد`;
    return `التقصير على مسؤول الحساب: ${why}، فـ${what}.`;
  }
  const name = b.name ?? '—';
  const rank = b.rank ? ` (${b.rank})` : '';
  switch (w.type) {
    case 'pickup_unclaimed': return `${name}${rank} كان عليه سحب ${leads} من ${doc}، ومرّت ساعتان دون أن يتصل بهم أحد.`;
    case 'pickup_uncalled': return `${name} سحب ${leads} من ${doc} ولم يتصل بهم خلال ساعتين من وصولهم.`;
    case 'day1_calls': return `${name} كان عليه الاتصال مرتين في اليوم الأول بـ${leads} (${doc}) ولم يفعل.`;
    case 'day2_calls': return b.reason === 'pool' ? `${name}${rank} كان عليه سحب ${leads} من ${doc} لمكالمات اليوم الثاني، ولم يسحبهم أحد.` : `${name} كان لديه ${leads} في اليوم الثاني (${doc}) ولم يتصل مرتين.`;
    case 'whatsapp': return `${name} كان عليه إرسال واتساب إلى ${leads} لم يردّوا يومين (${doc}) ولم يرسل.`;
    case 'close': return `${name} كان عليه إغلاق ${leads} مرّ عليهم يوم بعد الواتساب دون رد (${doc}).`;
    case 'reminder_call': return `${name} كان عليه الاتصال بـ${bookings} لتذكيرهم قبل الموعد بيوم (${doc}) ولم يتصل.`;
    case 'reminder_message': return `${name} كان عليه إرسال رسالة يوم الموعد إلى ${bookings} (${doc}) ولم يرسل.`;
    default: return `${name}: ${w.label} — ${n}`;
  }
}

function leadLine(w: Warning, l: WLead): string {
  switch (w.type) {
    case 'pickup_unclaimed':
    case 'pickup_uncalled':
      return `وصل ${time(l.arrivedAt)}${l.claimedAt ? ` · سُحب ${time(l.claimedAt)}` : ''} · ${l.contactAt ? `أول مكالمة ${time(l.contactAt)}${l.contactBy ? ` من ${l.contactBy}` : ''} (بعد ${twMinutes(l.waitedMinutes)})` : `لم يتصل به أحد بعد (مضى ${twMinutes(l.waitedMinutes)})`}`;
    case 'day1_calls':
    case 'day2_calls': return `${l.callsToday ?? 0} من مكالمتين في هذا اليوم`;
    case 'whatsapp': return `${l.attempts ?? 0} محاولات دون واتساب`;
    case 'close': return `أُرسل الواتساب ${time(l.whatsappAt)} وما زال مفتوحًا`;
    default: { const v = splitWall(l.visitAt); return `الموعد ${v.weekday} ${v.date} ${v.time}`; }
  }
}

/**
 * رقابة الفريق: the original dashboard's team watch. The speed of the first call per unit, the tally of shortcomings per
 * person, and every warning as one sentence that names who, what and how many, with the leads behind it.
 */
export function TeamWatchView() {
  const t = useTerms();
  const today = cairoToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [doctorId, setDoctorId] = useState('');
  const [doctors, setDoctors] = useState<{ id: number; name: string }[]>([]);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [person, setPerson] = useState('');
  const [type, setType] = useState('');
  const [pendOpen, setPendOpen] = useState(false);
  const [pendDoctor, setPendDoctor] = useState('');
  const [pendHolder, setPendHolder] = useState('');
  const [missDoctor, setMissDoctor] = useState('');
  const [missHolder, setMissHolder] = useState('');

  useEffect(() => { apiRequest<any[]>('/doctors').then((d) => setDoctors(d.filter((x) => x.active !== false).map((x) => ({ id: x.id, name: x.name })))).catch(() => setDoctors([])); }, []);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const qs = new URLSearchParams({ from, to });
    if (doctorId) qs.set('doctorId', doctorId);
    try { setData(await apiRequest<Data>(`/team-watch?${qs}`)); } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر التحميل'); } finally { setLoading(false); }
  }, [from, to, doctorId]);
  useEffect(() => { void load(); }, [load]);

  const typeKeys = data ? Object.keys(data.types) : [];
  const rows = useMemo(() => (data ? data.warnings.filter((w) => (!type || w.type === type) && (!person || personKeys(w).includes(person))) : []), [data, type, person]);
  const notes: string[] = [];
  if (data) {
    const off = data.days.filter((d) => d.weeklyOff).map((d) => d.day);
    if (off.length) notes.push(`الإجازة الأسبوعية: ${off.join('، ')}، ولا شيء مطلوب فيها.`);
    if (data.days.some((d) => d.endOfDayPending)) notes.push(`اليوم لم ينتهِ بعد: تحذيرات آخر اليوم (المكالمات والواتساب والإغلاق والتذكير) تظهر بعد الساعة ${data.hours.close}:00. الظاهر الآن: من مرّت عليهم ساعتان، ورسائل المواعيد التي فات وقتها.`);
    if (data.from !== from || data.to !== to) notes.push(`قُصّرت الفترة إلى ${data.from} ← ${data.to} (الحد الأقصى ${data.maxDays} يومًا).`);
  }
  const pending = data?.pendingToday?.bookings ?? [];
  const pendDoctors = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of pending) m.set(String(b.doctorId ?? ''), b.doctorName ?? `بدون ${t.unit}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [pending, t.unit]);
  // stopped staff get no place in the picker; their bookings still count under «الكل»
  const pendHolders = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of pending) if (b.holderId && b.holderLive) m.set(b.holderId, b.holderName ?? '—');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [pending]);
  const missed = data?.missedPending ?? [];
  const missDoctors = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of missed) m.set(String(b.doctorId ?? ''), b.doctorName ?? `بدون ${t.unit}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [missed, t.unit]);
  const missHolders = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of missed) if (b.holderId && b.holderLive) m.set(b.holderId, b.holderName ?? '—');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [missed]);
  const missRows = missed.filter((b) => (!missDoctor || String(b.doctorId ?? '') === missDoctor) && (!missHolder || b.holderId === missHolder));
  const pendRows = pending.filter((b) => (!pendDoctor || String(b.doctorId ?? '') === pendDoctor) && (!pendHolder || b.holderId === pendHolder));
  const speedRows = data ? (data.speed.doctors.length > 1 ? [...data.speed.doctors, data.speed.total] : data.speed.doctors) : [];
  const multiDay = data ? data.from !== data.to : false;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-head">
        <div>
          <h1>رقابة الفريق</h1>
          <p className="sub">{data ? `ساعات العمل من ${String(data.hours.open).padStart(2, '0')}:00 إلى ${String(data.hours.close).padStart(2, '0')}:00 · أول مكالمة خلال ${twMinutes(data.pickupLimitMinutes)}` : 'قواعد المتابعة يومًا بيوم، ومن المسؤول عن كل تقصير.'}</p>
        </div>
      </div>

      <div className="card ov-filters" role="search">
        <div className="ov-field"><span>من</span><DateField value={from} max={to} onChange={(v) => setFrom(v || today)} aria-label="من" /></div>
        <div className="ov-field"><span>إلى</span><DateField value={to} min={from} max={today} onChange={(v) => setTo(v || today)} aria-label="إلى" /></div>
        <label><span>{t.unit}</span>
          <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        <button type="button" onClick={() => { setFrom(today); setTo(today); }}>اليوم</button>
        <button type="button" onClick={() => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 6); setFrom(d.toISOString().slice(0, 10)); setTo(today); }}>آخر 7 أيام</button>
        {loading && <span className="hint">جارٍ التحميل…</span>}
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {notes.length > 0 && <p className="hint tw-note">{notes.join(' ')}</p>}

      {data && data.missedPending && data.missedPending.length > 0 && (
        <section className="card ops-card" id="tw-missed">
          <div className="ops-head">
            <h3 className="tw-missed-title">فات موعدهم وهم بانتظار التأكيد ({missRows.length})</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Select value={missDoctor} onChange={(e) => setMissDoctor(e.target.value)} aria-label={t.unit}>
                <option value="">كل {t.units}</option>
                {missDoctors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </Select>
              <Select value={missHolder} onChange={(e) => setMissHolder(e.target.value)} aria-label={t.rep}>
                <option value="">كل موظفي {t.reps}</option>
                {missHolders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </Select>
            </div>
          </div>
          <p className="hint">{t.bookings} في الفترة المختارة مرّ موعدها ولم تُسجَّل لها نتيجة مكالمة التذكير (لا تأكيد ولا تأجيل ولا «لم يرد»). مع كل حجز: الموظف الماسك له، وهل اتصل به قبل الموعد، والملاحظات.</p>
          {missRows.length === 0 ? <p className="hint">لا شيء مع هذا الاختيار.</p> : (
            <div className="tw-list">
              {missRows.map((b) => {
                const v = splitWall(b.visitAt);
                const tried = b.calls > 0 || b.reminderResults.length > 0 || b.reminderAt;
                return (
                  <article key={b.bookingId} className={`tw-card${tried ? '' : ' am'}`}>
                    <p className="tw-head">
                      {b.holderName ? `${b.holderName}${b.holderLive ? '' : ' (موظف متوقف)'}` : 'لا يوجد موظف ماسك له'}: <Link href={`/leads/${b.leadId}`}>{b.name}</Link> <span className="hint" dir="ltr">{b.phone ?? ''}</span>
                    </p>
                    <p className="tw-meta">الموعد {v.weekday} {v.date} {v.time} · {b.doctorName ?? '—'}{b.noShow ? ' · سُجّل أنه لم يحضر' : ''}</p>
                    <ul>
                      <li className={tried ? undefined : 'tw-bad'}>
                        {b.calls > 0
                          ? `اتصل به ${b.calls === 1 ? 'مرة واحدة' : b.calls === 2 ? 'مرتين' : `${b.calls} مرات`} قبل الموعد${b.answered ? ` (ردّ في ${b.answered})` : ' ولم يرد'}، آخرها ${time(b.lastCallAt)}${b.lastCallBy ? ` من ${b.lastCallBy}` : ''}.`
                          : b.reminderAt || b.reminderResults.length ? 'لا توجد مكالمات من الهاتف مسجّلة قبل الموعد.' : 'لم يتصل به أحد قبل الموعد.'}
                      </li>
                      {b.reminderResults.length > 0 && <li>نتائج مكالمة التذكير: {b.reminderResults.map((r) => `${time(r.at)}${r.by ? ` ${r.by}` : ''}`).join('، ')}</li>}
                      {b.noAnswers > 0 && <li>لم يرد على التذكير {b.noAnswers} مرة.</li>}
                      {b.callNotes.map((n, i) => <li key={i}>ملاحظة على المكالمة {time(n.at)}{n.by ? ` (${n.by})` : ''}: {n.text}</li>)}
                      {b.bookingNotes && <li>ملاحظات الحجز: {b.bookingNotes}</li>}
                      {b.leadNotes && <li>ملاحظات {withAl(t.client)}{b.leadNotesAt ? ` (${time(b.leadNotesAt)})` : ''}: {b.leadNotes}</li>}
                      {!b.callNotes.length && !b.bookingNotes && !b.leadNotes && <li className="hint">لا توجد ملاحظات.</li>}
                    </ul>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {data && data.pendingToday && (
        <section className="card ops-card" id="tw-pending">
          <button type="button" className={`tw-pend-tile${pendOpen ? ' on' : ''}${pending.length ? ' hot' : ''}`} aria-expanded={pendOpen} onClick={() => setPendOpen(!pendOpen)}>
            <span className="tw-pend-n">{pending.length}</span>
            <span>
              <b>بانتظار التأكيد اليوم</b>
              <span className="hint">{`${t.bookings} التي موعدها اليوم (${data.pendingToday.day}) ولم تُسجَّل نتيجة مكالمة التذكير لها بعد. اضغط لعرضها.`}</span>
            </span>
          </button>
          {pendOpen && (
            <>
              <div className="ops-head" style={{ marginTop: 12 }}>
                <h3>بانتظار التأكيد اليوم ({pendRows.length})</h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Select value={pendDoctor} onChange={(e) => setPendDoctor(e.target.value)} aria-label={t.unit}>
                    <option value="">كل {t.units}</option>
                    {pendDoctors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </Select>
                  <Select value={pendHolder} onChange={(e) => setPendHolder(e.target.value)} aria-label={t.rep}>
                    <option value="">كل موظفي {t.reps}</option>
                    {pendHolders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </Select>
                </div>
              </div>
              {pendRows.length === 0 ? <p className="hint">لا توجد {t.bookings} بانتظار التأكيد اليوم.</p> : (
                <div className="table-wrap">
                  <table className="ops-table">
                    <thead><tr><th>{t.client}</th><th>الهاتف</th><th>الموعد</th><th>{t.unit}</th><th>الموظف المسؤول</th></tr></thead>
                    <tbody>
                      {pendRows.map((b) => (
                        <tr key={b.bookingId}>
                          <td><Link href={`/leads/${b.leadId}`}>{b.name}</Link></td>
                          <td><span className="hint" dir="ltr">{b.phone ?? ''}</span></td>
                          <td>{splitWall(b.visitAt).time || '—'}</td>
                          <td>{b.doctorName ?? '—'}</td>
                          <td>{b.holderName ?? <span className="hint">غير مسحوب</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {data && (
        <section className="card ops-card">
          <h3>سرعة أول مكالمة لكل {t.unit}</h3>
          <p className="hint">من وصول {withAl(t.client)} (أو من بداية ساعات العمل إن وصل خارجها) حتى أول مكالمة، بساعات العمل فقط.</p>
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>{t.unit}</th><th>وصلوا</th><th>تم الاتصال</th><th>المتوسط</th><th>الوسيط</th><th>خلال ساعتين</th><th>بانتظار أول مكالمة</th></tr></thead>
              <tbody>
                {speedRows.length === 0 && <tr><td colSpan={7} className="hint">لم يصل أي {t.client} في هذه الفترة.</td></tr>}
                {speedRows.map((r) => {
                  const total = r.doctorId == null && r.doctorName === 'الإجمالي';
                  const slow = r.avgMinutes != null && r.avgMinutes > data.pickupLimitMinutes;
                  return (
                    <tr key={`${r.doctorId}-${r.doctorName}`} className={total ? 'tw-total' : undefined}>
                      <td>{total ? <b>{r.doctorName}</b> : r.doctorName}</td>
                      <td>{r.leads}</td><td>{r.contacted}</td>
                      <td><span className={`tw-num${slow ? ' hot' : ''}`}>{twMinutes(r.avgMinutes)}</span></td>
                      <td>{twMinutes(r.medianMinutes)}</td>
                      <td>{r.withinLimit} <span className="hint">({r.withinLimitPct}%)</span></td>
                      <td><span className={`tw-num${r.waiting ? ' hot' : ''}`}>{r.waiting}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && (
        <section className="card ops-card">
          <h3>التقصير لكل شخص</h3>
          <p className="hint">عدد مرات التقصير في كل قاعدة. اضغط على الاسم لعرض تحذيراته فقط.</p>
          <div className="table-wrap">
            <table className="ops-table tw-people">
              <thead><tr><th>الشخص</th>{typeKeys.map((k) => <th key={k} title={data.types[k]}>{data.types[k]}</th>)}<th>الإجمالي</th><th>مكالماته في الفترة</th></tr></thead>
              <tbody>
                {data.people.length === 0 && <tr><td colSpan={typeKeys.length + 3} className="hint">لا يوجد تقصير في هذه الفترة.</td></tr>}
                {data.people.map((p) => (
                  <tr key={p.key} className={person === p.key ? 'tw-picked' : undefined}>
                    <td><button type="button" className="link-btn" onClick={() => { setPerson(person === p.key ? '' : p.key); document.getElementById('tw-warnings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{personName(p)}</button></td>
                    {typeKeys.map((k) => <td key={k}><span className={`tw-num${p.byType[k] ? ' hot' : ''}`}>{p.byType[k] || '·'}</span></td>)}
                    <td><b>{p.total}</b></td>
                    <td>{p.kind === 'rep' ? p.calls : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && (
        <section className="card ops-card" id="tw-warnings">
          <div className="ops-head">
            <h3>التحذيرات ({rows.length})</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="الشخص">
                <option value="">كل الأشخاص</option>
                {data.people.map((p) => <option key={p.key} value={p.key}>{personName(p)}</option>)}
              </Select>
              <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="نوع التحذير">
                <option value="">كل الأنواع</option>
                {typeKeys.map((k) => <option key={k} value={k}>{data.types[k]}</option>)}
              </Select>
            </div>
          </div>
          {rows.length === 0 ? <p className="hint">لا توجد تحذيرات.</p> : (
            <div className="tw-list">
              {rows.map((w, i) => {
                const meta = [w.label];
                if (multiDay) meta.unshift(`${weekday(w.day)} ${w.day}`);
                if (w.blame.backups?.length) meta.push(`وكان يمكن أن يسحبهم أيضًا: ${w.blame.backups.join('، ')}`);
                return (
                  <article key={`${w.type}-${w.day}-${i}`} className={`tw-card${w.blame.kind === 'account_manager' ? ' am' : ''}`}>
                    <p className="tw-head">{twSentence(w, { unit: t.unit })}</p>
                    <p className="tw-meta">{meta.join(' · ')}</p>
                    <details open={w.count <= 3}>
                      <summary>{w.type.startsWith('reminder') ? t.bookings : t.clients} ({w.count})</summary>
                      <ul>
                        {w.leads.map((l) => (
                          <li key={`${l.id}-${l.bookingId ?? ''}`}>
                            <Link href={`/leads/${l.id}`}>{l.name}</Link> <span className="hint" dir="ltr">{l.phone ?? ''}</span> — <span className="hint">{leadLine(w, l)}</span>
                          </li>
                        ))}
                        {w.count > w.leads.length && <li className="hint">و{w.count - w.leads.length} غيرهم</li>}
                      </ul>
                    </details>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { isOpen, MEETING_STATUS, timeLabel, type MeetingRequest } from '../../lib/meetings';
import { phoneError } from '../../lib/validate';
import { addDays, cairoTodayDate, DateField, iso, longDate, parseIso } from '../ui/DatePicker';

const Icon = ({ name }: { name: string }) => <span className="material-symbols-outlined" aria-hidden="true">{name}</span>;

/** Half hours from 10:00 to 20:00 (the server sends the same list; this is only the first paint). */
const DEFAULT_SLOTS = Array.from({ length: 21 }, (_, i) => `${String(10 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

/** Now in Cairo as «HH:MM», to hide today's past times. */
const cairoTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

/**
 * «احجز موعدًا» in place of «تواصل مع الدعم» when no plan is on offer: the company's admin picks a day and a time, the
 * platform admin sees it with the company's contacts, holds the meeting and prepares a plan for the company. While a
 * meeting is waiting, the box shows it (and its state) instead of the form.
 */
export function MeetingBooking({ canManage, toast }: { canManage: boolean; toast: (message: string, kind?: 'good' | 'bad') => void }) {
  const [items, setItems] = useState<MeetingRequest[] | null>(null);
  const [slots, setSlots] = useState(DEFAULT_SLOTS);
  const [maxDays, setMaxDays] = useState(60);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ items: MeetingRequest[]; slots: string[]; max_days_ahead: number }>('/meeting-requests')
      .then((r) => {
        setItems(r.items);
        if (r.slots?.length) setSlots(r.slots);
        if (r.max_days_ahead) setMaxDays(r.max_days_ahead);
      })
      .catch(() => setItems([]));
  }, []);

  const today = cairoTodayDate();
  const min = iso(today);
  const max = iso(addDays(today, maxDays));
  const isFriday = (d: string) => parseIso(d)?.getDay() === 5;
  const now = cairoTime();
  const shownSlots = day === min ? slots.filter((s) => s > now) : slots;
  const current = items?.find(isOpen) ?? null;
  const last = !current ? items?.find((m) => m.status === 'done' || m.status === 'cancelled') ?? null : null;

  function pickDay(d: string) {
    setDay(d);
    setError(isFriday(d) ? 'لا نحدد مواعيد يوم الجمعة، اختر يومًا آخر' : null);
    if (d === min && time && time <= cairoTime()) setTime('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!day) return setError('اختر يوم الموعد');
    if (isFriday(day)) return setError('لا نحدد مواعيد يوم الجمعة، اختر يومًا آخر');
    if (!time) return setError('اختر ساعة الموعد');
    const phoneProblem = phone.trim() ? phoneError(phone.trim(), { label: 'رقم التواصل' }) : null;
    if (phoneProblem) return setError(phoneProblem);
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ item: MeetingRequest; message: string }>('/meeting-requests', {
        method: 'POST',
        body: { meeting_date: day, meeting_time: time, contact_phone: phone.trim() || undefined, note: note.trim() || undefined },
      });
      setItems((list) => [r.item, ...(list ?? [])]);
      setOpen(false);
      setDay('');
      setTime('');
      setNote('');
      toast(r.message, 'good');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذّر حجز الموعد، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(m: MeetingRequest) {
    setBusy(true);
    try {
      await apiRequest(`/meeting-requests/${m.id}/cancel`, { method: 'POST' });
      setItems((list) => (list ?? []).map((x) => (x.id === m.id ? { ...x, status: 'cancelled' } : x)));
      toast('أُلغي الموعد', 'good');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'تعذّر إلغاء الموعد، حاول مرة أخرى', 'bad');
    } finally {
      setBusy(false);
    }
  }

  if (current) {
    const st = MEETING_STATUS[current.status];
    return (
      <div className="bl-empty bl-meeting">
        <Icon name="event_available" />
        <strong>موعدك مع فريق المنصة</strong>
        <span className="bl-meeting-when">
          {longDate(current.meeting_date)}، الساعة {timeLabel(current.meeting_time)}
        </span>
        <span className={`badge tone-${st.tone}`}>{st.label}</span>
        <span>
          {current.status === 'new'
            ? 'سنتواصل معك لتأكيد الموعد، وبعد الاجتماع نجهّز لك باقة تناسب فريقك وتظهر هنا.'
            : 'تأكد الموعد. بعد الاجتماع نجهّز لك باقة تناسب فريقك وتظهر هنا.'}
        </span>
        {current.admin_note && <p className="bl-meeting-note">{current.admin_note}</p>}
        {canManage && (
          <button type="button" className="bl-meeting-cancel" disabled={busy} onClick={() => cancel(current)}>
            إلغاء الموعد
          </button>
        )}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="bl-empty">
        <Icon name="inventory_2" />
        <strong>لا توجد باقات متاحة الآن</strong>
        <span>احجز موعدًا مع فريق المنصة لنتعرّف على احتياج فريقك ونجهّز لك باقة خاصة به.</span>
        {last?.status === 'done' && <span>تم اجتماعك السابق، وسنضيف باقتك هنا قريبًا.</span>}
        {canManage ? (
          <button type="button" className="primary bl-meeting-open" onClick={() => setOpen(true)} disabled={items === null}>
            <Icon name="calendar_month" />
            احجز موعدًا
          </button>
        ) : (
          <span className="hint">حجز الموعد لمن لديه صلاحية إدارة الاشتراك والدفع.</span>
        )}
      </div>
    );
  }

  return (
    <form className="bl-meeting-form" onSubmit={submit} noValidate>
      <div className="bl-meeting-head">
        <strong>احجز موعدًا مع فريق المنصة</strong>
        <span>اختر اليوم والساعة المناسبين لك (بتوقيت القاهرة).</span>
      </div>
      <label className="ac-field">
        <span>اليوم</span>
        <DateField value={day} onChange={pickDay} min={min} max={max} placeholder="اختر اليوم" aria-label="يوم الموعد" required />
      </label>
      <div className="ac-field">
        <span id="meeting-time-label">الساعة</span>
        {!day ? (
          <p className="hint">اختر اليوم أولًا.</p>
        ) : shownSlots.length === 0 ? (
          <p className="hint">لا توجد مواعيد متبقية اليوم، اختر يومًا آخر.</p>
        ) : (
          <div className="bl-slots" role="radiogroup" aria-labelledby="meeting-time-label">
            {shownSlots.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={time === s} className={`bl-slot${time === s ? ' on' : ''}`} onClick={() => { setTime(s); setError(null); }}>
                {timeLabel(s)}
              </button>
            ))}
          </div>
        )}
      </div>
      <label className="ac-field">
        <span>رقم للتواصل <i>(اختياري)</i></span>
        <input type="tel" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} placeholder="01xxxxxxxxx" autoComplete="tel" />
      </label>
      <label className="ac-field">
        <span>ملاحظة <i>(اختياري)</i></span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder="مثلًا: عدد أعضاء الفريق، أو ما تحتاجه في الباقة" />
      </label>
      {error && <p className="bl-meeting-error" role="alert">{error}</p>}
      <div className="bl-meeting-actions">
        <button type="submit" className="primary" disabled={busy}>{busy ? 'جارٍ الحجز…' : 'احجز الموعد'}</button>
        <button type="button" onClick={() => { setOpen(false); setError(null); }} disabled={busy}>إلغاء</button>
      </div>
    </form>
  );
}

'use client';

import { useTerms } from '../shell/TermsProvider';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ATTENDANCE_CHOICES,
  attendanceLabel,
  attendedValue,
  bookingQuery,
  cairoToday,
  daysSinceVisit,
  EMPTY_BOOKING_FILTERS,
  reminderOwed,
  reminderState,
  resultOverdue,
  RESULT_GRACE_DAYS,
  searching,
  splitWall,
  type AttendanceChoice,
  type BookingFilters,
  type BookingList,
  type BookingRow,
} from '../../lib/bookings';
import { ApiError, apiRequest } from '../../lib/http';
import { withAl, withoutAl, type Terms } from '../../lib/terms';
import type { Doctor } from '../../lib/types';
import { ModalShell } from '../ui/ModalShell';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import type { Rep } from './LeadForm';
import { Select } from '../ui/Select';
import { DateField, DateRangeField, doctorSince, PAST_PRESETS } from '../ui/DatePicker';

const failed = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');

/**
 * الحجوزات والتذكيرات (the original's #/bookings) on /api/bookings: every booking with its reminder call, the clinic's
 * attendance report (per row or for a selection), cancelling, moving a visit, the case's name, handing the reminder
 * call to another rep, and the copy-ready summary. Searching by name looks through every date.
 */
export function BookingsView({
  terms: t,
  initial,
  doctors,
  reps,
  canManage,
}: {
  terms: Terms;
  initial: BookingList;
  doctors: Doctor[];
  reps: Rep[];
  canManage: boolean;
}) {
  const [filters, setFilters] = useState<BookingFilters>(EMPTY_BOOKING_FILTERS);
  const [data, setData] = useState(initial);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<number | null>(null);
  const [moving, setMoving] = useState<BookingRow | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const first = useRef(true);
  const lastFilters = useRef(filters);
  const top = useRef<HTMLElement>(null);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, promptDialog, dialog } = useDialogs();

  const load = useCallback(async (f: BookingFilters, p: number) => {
    setLoading(true);
    try {
      setData(await apiRequest<BookingList>(`/bookings${bookingQuery(f, p)}`));
      setSelected(new Set());
    } catch (e) {
      toast(failed(e), 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // new filters start from the first page
    if (lastFilters.current !== filters) {
      lastFilters.current = filters;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    load(filters, page);
  }, [filters, page, load]);

  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.q === search ? f : { ...f, q: search })), 300);
    return () => clearTimeout(id);
  }, [search]);

  const reload = () => load(filters, data.page);
  const goTo = (p: number) => {
    setPage(p);
    top.current?.scrollIntoView({ block: 'start' });
  };
  // the chosen doctor's (or the only one's) dates start on the day it joined the system
  const since = doctorSince(doctors.find((d) => String(d.id) === String(filters.doctor_id)) ?? (doctors.length === 1 ? doctors[0] : undefined));
  useEffect(() => {
    if (!since) return;
    setFilters((f) => {
      const up = (d: string) => (d && d < since ? since : d);
      const next = { ...f, from: up(f.from), to: up(f.to), booked_from: up(f.booked_from), booked_to: up(f.booked_to) };
      return next.from !== f.from || next.to !== f.to || next.booked_from !== f.booked_from || next.booked_to !== f.booked_to ? next : f;
    });
  }, [since]);
  const set = <K extends keyof BookingFilters>(k: K, v: BookingFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const rows = data.bookings;
  const isSearch = searching(filters);
  const filtered = !!(filters.q || filters.needs_attendance || filters.from || filters.to || filters.booked_from || filters.booked_to || filters.doctor_id);
  const today = cairoToday();

  // ---- what the list says about itself -------------------------------------------------------------------------
  // the whole list's counts (every page), from the server
  const { owed, late } = data.counts;
  const lateResults = filters.needs_attendance ? data.counts.overdue : 0;
  const offset = (data.page - 1) * data.limit;
  const B = withoutAl(t.bookings);
  const note = isSearch
    ? rows.length
      ? `${data.total} ${t.booking} فيهم «${filters.q.trim()}» — من كل التواريخ، فلاتر الأيام واقفة.`
      : `لا يوجد ${t.booking} يطابق «${filters.q.trim()}».`
    : filters.needs_attendance
      ? rows.length
        ? `${data.total} ${t.booking} فات موعده ولم تُسجَّل نتيجته بعد.${lateResults ? ` ${lateResults} منهم مضى عليهم أكثر من ${RESULT_GRACE_DAYS} أيام - اتصل ب${withAl(t.unit)}.` : ''}`
        : `لا يوجد ${B} بحاجة إلى تسجيل نتيجة.`
      : rows.length
        ? `${data.total} ${t.booking} — ${owed} لم تُجرَ لهم ${t.reminder} بعد${late ? ` (${late} تأخّر عن موعد التذكير)` : ''}.`
        : filtered
          ? `لا يوجد ${B} في هذه المدة.`
          : `لا يوجد ${B} بعد. أول ما ${withAl(t.rep)} يحجز من التطبيق سيظهر هنا.`;

  // ---- actions --------------------------------------------------------------------------------------------------
  async function record(ids: number[], choice: AttendanceChoice, { force = false, ask = false } = {}) {
    const live = rows.filter((b) => ids.includes(b.id) && b.status !== 'cancelled');
    if (!live.length) {
      toast(`لا يوجد ${t.booking} متحدد قابل لتسجيل الحضور`, 'warning');
      return false;
    }
    const label = attendanceLabel(choice, t.attended, false, t);
    if (ask) {
      const ok = await confirmDialog(`تسجيل "${label}" لـ ${live.length} ${t.booking}`, {
        sub: `تدخل هذه النتيجة في الحسابات. لن يتغيّر ما سُجِّل سابقًا، وما سُجِّل بالخطأ يمكنك التراجع عنه من عمود الحضور.`,
        confirmLabel: 'سجّل',
        danger: false,
      });
      if (!ok) return false;
    }
    try {
      // the server takes 500 a call; a page can select up to 1000
      const res = { updated: 0, skipped: 0 };
      for (let i = 0; i < live.length; i += 500) {
        const part = await apiRequest<{ updated: number; skipped: number }>('/bookings/attendance', {
          method: 'POST',
          body: { booking_ids: live.slice(i, i + 500).map((b) => b.id), attended: attendedValue(choice), ...(force && { force: true }) },
        });
        res.updated += part.updated;
        res.skipped += part.skipped;
      }
      toast(`سُجِّل ${res.updated} ${t.booking}: ${label}${res.skipped ? ` (${res.skipped} تُركوا: مسجّلون سابقًا أو لم يحن موعدهم بعد)` : ''}`, 'good');
      reload();
      return true;
    } catch (e) {
      toast(failed(e), 'bad');
      return false;
    }
  }

  async function cancel(b: BookingRow) {
    const ok = await confirmDialog(`إلغاء ${withAl(t.booking)}`, { sub: `تلغي ${t.booking} ${b.lead_name}؟ ${withAl(t.client)} سيعود لمتابعة لاحقة.`, confirmLabel: `الغي ${withAl(t.booking)}` });
    if (!ok) return;
    setBusy(b.id);
    try {
      await apiRequest(`/bookings/${b.id}/cancel`, { method: 'POST' });
      toast(`أُلغي ${t.booking} ${b.lead_name}`, 'good');
      reload();
    } catch (e) {
      toast(failed(e), 'bad');
    } finally {
      setBusy(null);
    }
  }

  async function cancelSelected() {
    const live = rows.filter((b) => selected.has(b.id) && b.status === 'scheduled');
    if (!live.length) return toast(`لا يوجد ${t.booking} محدد قابل للإلغاء`, 'warning');
    const ok = await confirmDialog(`إلغاء ${B} المحددة`, { sub: `${live.length} ${t.booking}. ${t.clients} سيعودون إلى المتابعة لاحقًا.`, confirmLabel: 'إلغاء' });
    if (!ok) return;
    const results = await Promise.allSettled(live.map((b) => apiRequest(`/bookings/${b.id}/cancel`, { method: 'POST' })));
    const done = results.filter((r) => r.status === 'fulfilled').length;
    toast(`أُلغي ${done} ${t.booking}${done < live.length ? `، ${live.length - done} فشلوا` : ''}`, done ? 'good' : 'bad');
    reload();
  }

  async function renameCase(b: BookingRow) {
    const next = await promptDialog('اسم الحالة', { sub: `إن كان ${withAl(t.booking)} لشخص آخر غير ${b.lead_name} (ابنه مثلًا) فاكتب اسمه.`, label: 'اسم الحالة', value: b.case_name || b.lead_name });
    if (next === null) return;
    try {
      await apiRequest(`/bookings/${b.id}`, { method: 'PATCH', body: { case_name: next } });
      toast('عُدّل اسم الحالة', 'good');
      reload();
    } catch (e) {
      toast(failed(e), 'bad');
    }
  }

  async function changeOwner(b: BookingRow, userId: string) {
    setBusy(b.id);
    try {
      const res = await apiRequest<{ reminder_owner_name: string | null }>(`/bookings/${b.id}/reminder-owner`, { method: 'POST', body: { user_id: userId } });
      toast(`حُوِّل تذكير ${b.lead_name} لـ${res.reminder_owner_name ?? t.rep}`, 'good');
      setData((d) => ({ ...d, bookings: d.bookings.map((x) => (x.id === b.id ? { ...x, reminder_owner_id: userId, reminder_owner_name: res.reminder_owner_name } : x)) }));
    } catch (e) {
      toast(failed(e), 'bad');
    } finally {
      setBusy(null);
    }
  }

  async function copySummary(b: BookingRow) {
    try {
      const { text } = await apiRequest<{ text: string }>(`/bookings/${b.id}/summary`);
      try {
        await navigator.clipboard.writeText(text);
        setCopied(b.id);
        setTimeout(() => setCopied((c) => (c === b.id ? null : c)), 1500);
      } catch {
        await openDialog({ title: `بيانات ${t.booking} ${b.lead_name}`, fields: [{ name: 'text', label: 'انسخها من هنا', type: 'textarea', value: text }], confirmLabel: 'تم', cancelLabel: 'إغلاق' });
      }
    } catch (e) {
      toast(failed(e), 'bad');
    }
  }

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const allSelected = rows.length > 0 && rows.every((b) => selected.has(b.id));

  return (
    <section className="bookings" ref={top}>
      <div className="toolbar leads-head">
        <h3 style={{ margin: 0 }}>
          {t.bookings} ومكالمات التذكير
        </h3>
        <div className="toolbar leads-tools">
          <label htmlFor="bookings-q" className="sr-only">
            بحث في {t.bookings}
          </label>
          <input type="search" id="bookings-q" placeholder={`ابحث في كل ${B}: اسم / حالة / رقم`} value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="bk-check" htmlFor="bookings-needs-attendance">
            <input
              type="checkbox"
              id="bookings-needs-attendance"
              checked={filters.needs_attendance}
              disabled={isSearch}
              onChange={(e) => set('needs_attendance', e.target.checked)}
            />
            فقط ما يحتاج إلى تسجيل نتيجة
          </label>
        </div>
      </div>

      <div className="toolbar bk-ranges">
        <fieldset className="bk-range" disabled={isSearch || filters.needs_attendance}>
          <legend>معاد {withAl(t.booking)}</legend>
          <DateRangeField
            id="bookings-from"
            aria-label={`معاد ${withAl(t.booking)}`}
            from={filters.from}
            to={filters.to}
            presets={['today', 'tomorrow', 'yesterday', 'thisWeek', 'nextWeek', 'last7', 'thisMonth', 'lastMonth', 'all']}
            min={since}
            onChange={(r) => setFilters((f) => ({ ...f, ...r, needs_attendance: false }))}
          />
        </fieldset>
        <fieldset className="bk-range" disabled={isSearch}>
          <legend>تاريخ الحجز</legend>
          <DateRangeField
            id="bookings-booked-from"
            aria-label="تاريخ الحجز"
            from={filters.booked_from}
            to={filters.booked_to}
            presets={PAST_PRESETS}
            min={since}
            max={today}
            onChange={(r) => setFilters((f) => ({ ...f, booked_from: r.from, booked_to: r.to }))}
          />
        </fieldset>
        {doctors.length > 1 && (
          <>
            <label className="sr-only" htmlFor="bookings-doctor">
              {t.unit}
            </label>
            <Select id="bookings-doctor" value={filters.doctor_id} onChange={(e) => set('doctor_id', e.target.value)}>
              <option value="">كل {t.units}</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </>
        )}
        <span className="spacer" />
        {filtered && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setSearch('');
              setFilters(EMPTY_BOOKING_FILTERS);
            }}
          >
            احذف الفلاتر
          </button>
        )}
      </div>

      {/* with no rows the table itself says it, once */}
      {rows.length > 0 && (
        <p className="ws-note" aria-live="polite">
          {note}
        </p>
      )}

      {canManage && selected.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="إجراءات على المتحدد">
          <span className="count">{selected.size} متحدد</span>
          <button type="button" onClick={() => record([...selected], 'examined', { ask: true })}>
            سجّل: {attendanceLabel('examined', t.attended, false, t)}
          </button>
          <button type="button" onClick={() => record([...selected], 'no_show', { ask: true })}>
            سجّل: لم يحضروا
          </button>
          <button type="button" className="danger" onClick={cancelSelected}>
            إلغاء {B}
          </button>
          <span className="spacer" />
          <button type="button" className="link-btn" onClick={() => setSelected(new Set())}>
            إلغاء التحديد
          </button>
        </div>
      )}

      <div className="table-wrap" aria-busy={loading}>
        <table id="bookings-table" className={loading ? 'is-loading' : undefined}>
          <thead>
            <tr>
              <th className="bk-name">
                {canManage ? (
                  <label className="ws-pick">
                    <input type="checkbox" aria-label="تحديد الكل" checked={allSelected} disabled={!rows.length} onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((b) => b.id)) : new Set())} />
                    {t.client}
                  </label>
                ) : (
                  t.client
                )}
              </th>
              <th>الهاتف</th>
              <th>{withAl(t.unit)}</th>
              <th>{withAl(t.service)}</th>
              <th>اليوم</th>
              <th>الساعة</th>
              <th>تاريخ التواصل</th>
              <th>تاريخ الحجز</th>
              <th>حجزه</th>
              <th>مسؤول التذكير</th>
              <th>التذكير</th>
              <th>الحضور</th>
              <th>
                <span className="sr-only">إجراءات</span>
              </th>
            </tr>
          </thead>
          <tbody id="bookings-tbody">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={13} className="empty-row">
                  {note}
                </td>
              </tr>
            ) : (
              rows.map((b) => {
                const when = splitWall(b.scheduled_for);
                const reminder = reminderState(b, t);
                const overdue = filters.needs_attendance && resultOverdue(b, today);
                const recorded = b.status === 'examined' || b.status === 'no_show';
                const current: AttendanceChoice = recorded ? (b.status as AttendanceChoice) : '';
                const ownerChoices = reps;
                const ownerLocked = !canManage || !reminderOwed(b) || !!b.reminder_call_at;
                return (
                  <tr key={b.id} className={[selected.has(b.id) && 'selected', overdue && 'warn-row'].filter(Boolean).join(' ') || undefined}>
                    <td className="bk-name">
                      {canManage ? (
                        <label className="ws-pick">
                          <input type="checkbox" aria-label={`تحديد ${b.lead_name}`} checked={selected.has(b.id)} onChange={(e) => toggle(b.id, e.target.checked)} />
                          <span>{b.lead_name}</span>
                        </label>
                      ) : (
                        b.lead_name
                      )}
                      {b.case_name && b.case_name !== b.lead_name && <div className="cell-sub">الحالة: {b.case_name}</div>}
                      {b.lead_notes && (
                        <div className="cell-sub lead-note" title={b.lead_notes}>
                          📝 {b.lead_notes}
                        </div>
                      )}
                      {b.notes && <div className="cell-sub">ملاحظة {withAl(t.booking)}: {b.notes}</div>}
                      {canManage && (
                        <button type="button" className="link-btn bk-rename" onClick={() => renameCase(b)} title="عدّل اسم الحالة">
                          ✎ اسم الحالة
                        </button>
                      )}
                    </td>
                    <td>
                      <span dir="ltr">{b.lead_phone}</span>
                      {b.alt_phone && (
                        <div className="cell-sub">
                          {b.alt_name || 'رقم آخر'}: <span dir="ltr">{b.alt_phone}</span>
                        </div>
                      )}
                    </td>
                    <td className="nowrap">{b.doctor_name}</td>
                    <td>{b.service_name || '—'}</td>
                    <td className="nowrap">
                      {when.weekday}
                      <div className="cell-sub">{when.date}</div>
                      {overdue && <span className="badge tone-critical">مضى عليه {daysSinceVisit(b, today)} يوم</span>}
                    </td>
                    <td className="nowrap">{when.time}</td>
                    <td className="nowrap">{splitWall(b.contacted_at).date}</td>
                    <td className="nowrap">{splitWall(b.booked_at).date}</td>
                    <td>{b.booked_by_name || '—'}</td>
                    <td>
                      <Select
                        aria-label={`مسؤول تذكير ${b.lead_name}`}
                        value={b.reminder_owner_id ?? ''}
                        disabled={ownerLocked || busy === b.id}
                        title={!canManage ? 'لا تملك صلاحية تحويل التذكير' : ownerLocked ? 'مكالمة التذكير أُنشئت أو انتهى الحجز - لا يوجد تذكير يتحوّل' : undefined}
                        onChange={(e) => changeOwner(b, e.target.value)}
                      >
                        {!ownerChoices.some((r) => r.user_id === b.reminder_owner_id) && (
                          <option value={b.reminder_owner_id ?? ''} disabled>
                            {b.reminder_owner_name ?? '— غير متوزع —'}
                          </option>
                        )}
                        {ownerChoices.map((r) => (
                          <option key={r.user_id} value={r.user_id}>
                            {r.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="bk-remind">
                      <span className={`bk-reminder ${reminder.tone}`}>{reminder.head}</span>
                      {b.reminder_message_at && (
                        <span title="رسالة التذكير أُرسلت" aria-label="رسالة التذكير أُرسلت">
                          {' '}
                          📨
                        </span>
                      )}
                      {reminder.due && (
                        <div className={`cell-sub${reminder.tone === 'late' ? ' bk-late' : ''}`}>
                          {reminder.tone === 'late' ? '⚠ تأخّر - كان ' : 'التذكير: '}
                          <span className="bk-when">
                            <span dir="ltr">{reminder.due.date}</span> {reminder.due.time}
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      <Select
                        aria-label={`حضور ${b.lead_name}`}
                        value={current}
                        disabled={!canManage || b.status === 'cancelled' || busy === b.id}
                        onChange={async (e) => {
                          setBusy(b.id);
                          await record([b.id], e.target.value as AttendanceChoice, { force: recorded });
                          setBusy(null);
                        }}
                      >
                        {ATTENDANCE_CHOICES.map((c) => (
                          <option key={c} value={c}>
                            {attendanceLabel(c, t.attended, recorded, t)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="bk-actions">
                      <button type="button" onClick={() => copySummary(b)} title={`نسخ بيانات ${withAl(t.booking)}`}>
                        {copied === b.id ? 'تم النسخ ✓' : 'نسخ'}
                      </button>
                      {b.status === 'cancelled' && <span className="badge tone-critical">ملغي</span>}
                      {canManage && b.status === 'scheduled' && (
                        <>
                          <button type="button" onClick={() => setMoving(b)} title={`غيّر ${withAl(t.unit)} الموعد`}>
                            تغيير الموعد
                          </button>
                          <button type="button" disabled={busy === b.id} onClick={() => cancel(b)}>
                            إلغاء
                          </button>
                        </>
                      )}
                      {canManage && recorded && (
                        <button type="button" onClick={() => setMoving(b)} title="اليوم الذي حضرت فيه الحالة فعلًا">
                          صحّح التاريخ
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {data.pages > 1 && (
        <div className="pager">
          <span>
            {offset + 1}–{offset + rows.length} من {data.total}
          </span>
          <span className="spacer" />
          <button type="button" disabled={loading || data.page <= 1} onClick={() => goTo(data.page - 1)}>
            → السابق
          </button>
          <span>
            صفحة {data.page} من {data.pages}
          </span>
          <button type="button" disabled={loading || data.page >= data.pages} onClick={() => goTo(data.page + 1)}>
            التالي ←
          </button>
        </div>
      )}

      {moving && (
        <MoveVisit
          booking={moving}
          today={today}
          onClose={() => setMoving(null)}
          onSaved={(msg) => {
            setMoving(null);
            toast(msg, 'good');
            reload();
          }}
        />
      )}
      {dialog}
      {toasts}
    </section>
  );
}

/** Moves a live visit (the reminder call starts over), or corrects the day a recorded one happened. */
function MoveVisit({ booking: b, today, onClose, onSaved }: { booking: BookingRow; today: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const t = useTerms();
  const recorded = b.status !== 'scheduled';
  const [day, setDay] = useState(b.scheduled_for?.slice(0, 10) ?? today);
  const [time, setTime] = useState(b.scheduled_for?.slice(11, 16) ?? '12:00');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!day || !time) return setError('اختر اليوم والساعة');
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/bookings/${b.id}`, { method: 'PATCH', body: { scheduled_for: `${day} ${time}` } });
      onSaved(recorded ? `صُحّح تاريخ ${b.lead_name}` : `تغيّر موعد ${b.lead_name}`);
    } catch (err) {
      setError(failed(err));
      setSaving(false);
    }
  }

  return (
    <ModalShell title={recorded ? `تاريخ زيارة ${b.lead_name}` : `موعد جديد لـ${b.lead_name}`} onClose={onClose} busy={saving}>
      <form onSubmit={submit} noValidate>
        <p className="hint">
          {recorded
            ? `اليوم الذي حضرت فيه الحالة فعلًا، ويجب أن يكون في الماضي.`
            : `ستعود ${t.reminder} إلى حالة "مطلوبة" ليتم إجراؤها للموعد الجديد.`}
        </p>
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="move-day">اليوم</label>
            <DateField id="move-day" value={day} max={recorded ? today : undefined} onChange={setDay} required />
          </div>
          <div className="field">
            <label htmlFor="move-time">الساعة</label>
            <input id="move-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
          </div>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'جارٍ الحفظ…' : 'احفظ'}
          </button>
          <button type="button" onClick={onClose} disabled={saving}>
            إلغاء
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

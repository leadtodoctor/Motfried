/**
 * الحجوزات والتذكيرات (the original's #/bookings) on /api/bookings: the rows, the filters as a query string, and the
 * original's words for the reminder call, the attendance and the visit's day.
 */
import { CLINIC_TERMS, outcomeLabel, type Terms } from './terms';

/** GET /api/bookings row. Times are Cairo wall time, "2026-11-05 16:30". */
export interface BookingRow {
  id: number;
  status: 'scheduled' | 'examined' | 'no_show' | 'cancelled';
  scheduled_for: string | null;
  contacted_at: string | null;
  booked_at: string | null;
  reminder_call_at: string | null;
  reminder_outcome: string | null;
  reminder_message_at: string | null;
  no_answer_count: number;
  reminder_due_at: string | null;
  reminder_late: boolean;
  notes: string | null;
  case_name: string | null;
  lead_id: number;
  lead_name: string;
  lead_phone: string;
  lead_notes: string | null;
  alt_name: string | null;
  alt_phone: string | null;
  service_name: string | null;
  doctor_id: number;
  doctor_name: string;
  booked_by_id: string | null;
  booked_by_name: string | null;
  reminder_owner_id: string | null;
  reminder_owner_name: string | null;
}

/** GET /api/bookings: one page of the list, how many match, the pages, and what the whole list (every page) counts. */
export interface BookingList {
  bookings: BookingRow[];
  total: number;
  page: number;
  pages: number;
  limit: number;
  /** Still owed the reminder call, of those past its time, and visits waiting longer than RESULT_GRACE_DAYS for a result. */
  counts: { owed: number; late: number; overdue: number };
  truncated: boolean;
}

/** A page of the list holds 1000 bookings (the server's size when none is asked for). */
export const BOOKING_PAGE_SIZE = 1000;

export interface BookingFilters {
  q: string;
  needs_attendance: boolean;
  from: string;
  to: string;
  booked_from: string;
  booked_to: string;
  doctor_id: string;
}

export const EMPTY_BOOKING_FILTERS: BookingFilters = { q: '', needs_attendance: false, from: '', to: '', booked_from: '', booked_to: '', doctor_id: '' };

/** A name searches everything (two letters or more): the dates step aside for it, as in the original. */
export const searching = (f: BookingFilters) => f.q.trim().length >= 2;

/** The filters, and the page when past the first, as a query string. */
export function bookingQuery(f: BookingFilters, page = 1): string {
  const p = new URLSearchParams();
  if (searching(f)) p.set('q', f.q.trim());
  else {
    if (f.needs_attendance) p.set('needs_attendance', '1');
    else {
      if (f.from) p.set('from', f.from);
      if (f.to) p.set('to', f.to);
    }
    if (f.booked_from) p.set('booked_from', f.booked_from);
    if (f.booked_to) p.set('booked_to', f.booked_to);
  }
  if (f.doctor_id) p.set('doctor_id', f.doctor_id);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `?${s}` : '';
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** "2026-11-05 16:30" → its day, weekday and 12-hour time (the original's splitDateTime). */
export function splitWall(value: string | null | undefined): { date: string; time: string; weekday: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return { date: '—', time: '—', weekday: '—' };
  const h = Number(m[4]);
  return {
    date: `${m[1]}-${m[2]}-${m[3]}`,
    time: `${h % 12 === 0 ? 12 : h % 12}:${m[5]} ${h < 12 ? 'ص' : 'م'}`,
    weekday: WEEKDAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] ?? '—',
  };
}

/** Today in Cairo, whatever the laptop's clock says. */
export const cairoToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);

/** How long a visit may wait for the clinic's answer before its row turns red. */
export const RESULT_GRACE_DAYS = 3;

/** Whole days since the visit's day (0 while it is today or ahead). */
export function daysSinceVisit(b: Pick<BookingRow, 'scheduled_for'>, today = cairoToday()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(b.scheduled_for ?? ''));
  if (!m) return 0;
  const [y, mo, d] = today.split('-').map(Number);
  return Math.max(0, Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 864e5));
}

export const resultOverdue = (b: Pick<BookingRow, 'scheduled_for'>, today?: string) => daysSinceVisit(b, today) > RESULT_GRACE_DAYS;


/** Still owed a reminder call: none made yet, or the last one reached nobody. */
export const reminderOwed = (b: BookingRow) => b.status === 'scheduled' && (!b.reminder_call_at || b.reminder_outcome === 'reminder_no_answer');

/**
 * The reminder cell, the story the app's card tells: what the call ended in, or that it is still owed (لم يرد is tried
 * twice), when it is due (a day before the visit, at its time) and whether that has passed.
 */
export function reminderState(b: BookingRow, t: Terms = CLINIC_TERMS): { head: string; tone: 'done' | 'owed' | 'late' | 'muted'; due: { date: string; time: string } | null } {
  if (b.status === 'cancelled') return { head: 'ملغي', tone: 'muted', due: null };
  if (b.reminder_call_at && b.reminder_outcome !== 'reminder_no_answer') {
    return { head: b.reminder_outcome ? outcomeLabel(b.reminder_outcome, t) : 'أُنشئت', tone: 'done', due: null };
  }
  const head = b.reminder_call_at ? (b.no_answer_count >= 2 ? `${t.reminder_no_answer} مرتين` : `${t.reminder_no_answer} - تبقّت محاولة أخرى`) : 'لم تُجرَ بعد';
  if (b.status !== 'scheduled') return { head, tone: 'muted', due: null };
  const due = b.reminder_due_at ? splitWall(b.reminder_due_at) : null;
  return { head, tone: b.reminder_late ? 'late' : 'owed', due: due && { date: due.date, time: due.time } };
}

/** The attendance dropdown's choices; "" is "needs recording" (and, once something is recorded, "undo it"). */
export const ATTENDANCE_CHOICES = ['', 'examined', 'no_show'] as const;
export type AttendanceChoice = (typeof ATTENDANCE_CHOICES)[number];

export function attendanceLabel(choice: AttendanceChoice, attendedWord: string, recorded = false, t: Terms = CLINIC_TERMS): string {
  if (choice === '') return recorded ? `لم تُسجَّل (أعده إلى حالة «${t.attendance_pending}»)` : t.attendance_pending;
  if (choice === 'examined') return (attendedWord === 'اتكشف' || attendedWord === 'تم الكشف') ? 'حضر وتم الكشف' : `حضر (${attendedWord})`;
  return t.status_no_show;
}

/** "" → null (back to needs recording), examined → true, no_show → false: the API's `attended`. */
export const attendedValue = (c: AttendanceChoice): boolean | null => (c === '' ? null : c === 'examined');

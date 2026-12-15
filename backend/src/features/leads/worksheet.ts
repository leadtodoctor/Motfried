import { cairoDay, cairoWallStamp, Stamp, toInstant } from '../../common/clock/cairo-clock';
import { AttemptHistory, nextAction, NextAction, summarizeAttempts } from '../../modules/mobile/lifecycle/lifecycle';
import { CallPolicy, DEFAULT_CALL_POLICY } from '../../modules/mobile/lifecycle/call-policy';
import { Terms } from '../../modules/companies/industry/industries';

/**
 * The lead worksheet (the original's worksheet.js): the tracking sheet reps used to fill in by hand, rebuilt
 * entirely from what the system already holds. Nothing on it is typed by anyone: every column is derived from
 * the lead, its call history and its bookings. This file is the pure part (rows in, sheet rows out), so the
 * rules can be tested without a database; WorksheetService feeds it.
 */

/** How many call attempts get their own column, matching the sheet reps were using. */
export const TRACKED_ATTEMPTS = 4;

/** The most rows one worksheet page builds: a bigger sheet comes in pages (`page` and `limit`), never refused. */
export const WORKSHEET_PAGE = 10000;

/** Outcomes that mean the client actually picked up. */
const ANSWERED_OUTCOMES = ['very_interested', 'interested', 'not_interested', 'booked', 'examined', 'follow_up'];

const INTEREST_LABELS: Record<string, string> = {
  very_interested: 'مهتم جداً', interested: 'مهتم', not_interested: 'غير مهتم', booked: 'مهتم', examined: 'مهتم', no_show: 'مهتم',
  follow_up: 'مهتم', no_answer: 'لا يرد', unreachable: 'لا يرد', new: '',
};

const DIRECTION_LABELS: Record<string, string> = { outbound: 'صادرة', inbound: 'واردة', missed: 'فايتة' };

/**
 * The status column's states, as stable keys the screen colours by; the words come from `statusLabels`, which
 * follow the company's terms (a kitchen reads "عنده معاينة" where a clinic reads "حجز موعد").
 */
export const WORKSHEET_STATUSES = [
  'booked', 'attended', 'no_show', 'not_interested', 'unreachable', 'follow_up', 'interested',
  'needs_call', 'in_pool', 'call_again', 'done_today', 'whatsapp', 'review',
] as const;
export type WorksheetStatus = (typeof WORKSHEET_STATUSES)[number];

export function statusLabels(t: Terms): Record<WorksheetStatus, string> {
  return {
    booked: t.booking === 'حجز' ? 'حجز موعد' : `لديه ${t.booking}`,
    attended: t.attended === 'اتكشف' ? 'تم الكشف' : t.attended,
    no_show: 'لم يحضر',
    not_interested: 'لا يحتاج',
    unreachable: 'لا يرد',
    follow_up: 'متابعة لاحقة',
    interested: 'مهتم، يحتاج متابعة',
    needs_call: 'يحتاج اتصالًا',
    in_pool: 'في المخزون، بانتظار السحب',
    call_again: 'يحتاج مكالمة أخرى',
    done_today: 'انتهت مكالمات اليوم',
    whatsapp: 'لم يرد، أُرسل واتساب',
    review: 'يحتاج مراجعة',
  };
}

export interface WorksheetLead {
  id: number;
  name: string;
  phone: string;
  whatsapp_phone: string | null;
  alt_name: string | null;
  alt_phone: string | null;
  status: string;
  notes: string | null;
  claimed_at: Stamp;
  first_claimed_at: Stamp;
  whatsapp_sent_at: Stamp;
  whatsapp_count: number | string | null;
  rep_name: string | null;
  campaign_name: string | null;
  doctor_name: string | null;
  service_name: string | null;
}

/** One recorded call outcome of kind 'lead' (a reminder call is about a booking, not an attempt to reach the lead). */
export interface WorksheetCall {
  lead_id: number;
  created_at: Stamp;
  outcome: string;
  direction: string | null;
  duration_seconds: number | null;
  caller_name: string | null;
}

export interface WorksheetBooking {
  lead_id: number;
  status: string;
  scheduled_for: Stamp;
  notes: string | null;
  case_name: string | null;
  service_name: string | null;
}

export interface WorksheetRow {
  leadId: number;
  name: string;
  whatsappPhone: string;
  phone: string;
  altName: string;
  altPhone: string;
  notes: string;
  source: string;
  doctor: string;
  service: string;
  bookingNotes: string;
  caseName: string;
  called: string;
  answered: string;
  attempts: string[];
  whatsappContacted: string;
  lastContact: string;
  lastCallDirection: string;
  lastCallDuration: string;
  interest: string;
  booked: string;
  appointmentDate: string;
  appointmentTime: string;
  statusKey: WorksheetStatus;
  status: string;
  calledBy: string;
  rep: string;
}

/** '0ث' for no answer, otherwise 'Xد Yث', rolling over to 'Xس Yد' past the hour. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '';
  if (seconds <= 0) return '0ث';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}س ${m}د`;
  return m > 0 ? `${m}د ${s}ث` : `${s}ث`;
}

/** An instant as Cairo wall time, split into '2026-11-03' and '5:07 م'. */
export function splitCairo(value: Stamp): { date: string; time: string } {
  const at = toInstant(value);
  if (!at) return { date: '', time: '' };
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})/.exec(cairoWallStamp(at))!;
  const hour = Number(m[2]);
  return { date: m[1], time: `${hour % 12 === 0 ? 12 : hour % 12}:${m[3]} ${hour < 12 ? 'ص' : 'م'}` };
}

/**
 * The single status column, in priority order. A live appointment wins over everything; once attendance is
 * recorded the booking leaves 'scheduled' and the lead's own examined/no_show takes over.
 */
export function resolveStatus(lead: { status: string; claimed_at: Stamp }, booking: { status: string } | null, next: NextAction | null, callCount: number): WorksheetStatus {
  if (booking && booking.status === 'scheduled') return 'booked';
  if (lead.status === 'examined') return 'attended';
  if (lead.status === 'no_show') return 'no_show';
  // a no-show is back in «متابعة لاحقة» (leadStatusAfterVisit): the sheet says «لم يحضر» while that visit is the latest word
  if (lead.status === 'follow_up' && booking?.status === 'no_show') return 'no_show';
  if (lead.status === 'not_interested') return 'not_interested';
  if (lead.status === 'unreachable') return 'unreachable';
  if (lead.status === 'follow_up') return 'follow_up';
  // Interested but not booked is the row a manager most wants to find; the chase lifecycle says nothing about it.
  if (lead.status === 'interested' || lead.status === 'very_interested') return 'interested';
  if (callCount === 0) return 'needs_call';
  // Called, unresolved and owned by nobody (returned to the pool): there is no chase clock, it needs claiming.
  if (!lead.claimed_at) return 'in_pool';
  switch (next?.action) {
    case 'call':
      return 'call_again';
    case 'wait_tomorrow':
      return 'done_today';
    case 'whatsapp':
      return 'whatsapp';
    case 'close':
      return 'unreachable';
    default:
      // A status the lifecycle has no opinion on and no live booking to explain it (a 'booked' lead whose
      // booking is gone, most often). Blank is the one answer this sheet must never give.
      return 'review';
  }
}

const ms = (v: Stamp) => toInstant(v)?.getTime() ?? 0;

/**
 * The worksheet rows. `calls` and `bookings` are every row for these leads, already in order (calls by time,
 * bookings by id); `dials` holds each lead's outbound phone dials, which raise the attempt counts exactly as
 * they do on the rep's phone, so the sheet's "what now" matches what the app tells the rep.
 */
export function buildWorksheet(
  leads: WorksheetLead[],
  calls: WorksheetCall[],
  bookings: WorksheetBooking[],
  dials: Map<number, number[]>,
  terms: Terms,
  now: Date = new Date(),
  policy: CallPolicy = DEFAULT_CALL_POLICY,
  /** Each lead's full history with its callers (loadAttemptHistory); when given, the attempts come from it, as in the app. */
  history?: Map<number, AttemptHistory>,
): WorksheetRow[] {
  const labels = statusLabels(terms);
  const callsByLead = new Map<number, WorksheetCall[]>();
  for (const c of calls) {
    const list = callsByLead.get(c.lead_id) ?? [];
    list.push(c);
    callsByLead.set(c.lead_id, list);
  }
  // Last booking wins, cancelled included: it is still "the last thing that happened", and skipping it let an
  // older, already-attended visit resurface as live for a lead who booked again and cancelled.
  const bookingByLead = new Map<number, WorksheetBooking>();
  for (const b of bookings) bookingByLead.set(b.lead_id, b);
  const today = cairoDay(now);

  return leads.map((lead) => {
    const leadCalls = callsByLead.get(lead.id) ?? [];
    const last = bookingByLead.get(lead.id) ?? null;
    // A cancelled appointment is not an appointment: the booking columns read as for a lead who never booked.
    const booking = last && last.status === 'cancelled' ? null : last;

    // The four columns hold one chase cycle (two calls a day for two days), which starts at the current claim:
    // a lead picked up by a new rep shows the new rep's calls, not the previous rep's oldest four.
    const claimedAt = lead.claimed_at ? ms(lead.claimed_at) : null;
    const cycle = claimedAt === null ? leadCalls : leadCalls.filter((c) => ms(c.created_at) >= claimedAt);
    const attempts: string[] = [];
    for (let i = 0; i < TRACKED_ATTEMPTS; i++) {
      const call = cycle[i];
      if (!call) {
        attempts.push('');
        continue;
      }
      const { date, time } = splitCairo(call.created_at);
      attempts.push(date === today ? time : `${date} ${time}`);
    }

    const answered = leadCalls.some((c) => ANSWERED_OUTCOMES.includes(c.outcome));
    const lastCall = leadCalls.length ? leadCalls[leadCalls.length - 1] : null;
    const h = history?.get(lead.id);
    const tries = summarizeAttempts(
      h
        ? { results: h.results, dials: h.dials, starts: h.starts, firstClaimedAt: lead.first_claimed_at }
        : { results: leadCalls.map((c) => ({ at: c.created_at, kind: 'lead' })), dials: dials.get(lead.id) ?? [], firstClaimedAt: lead.first_claimed_at },
      now,
    );
    const next = nextAction({
      createdAt: lead.claimed_at,
      status: lead.status,
      whatsappSentAt: lead.whatsapp_sent_at,
      attemptsToday: tries.today,
      attemptDays: tries.days,
      attemptsTotal: tries.total,
      now,
      policy,
    });
    const scheduled = booking ? splitCairo(booking.scheduled_for) : { date: '', time: '' };
    const callers = [...new Set(leadCalls.map((c) => c.caller_name).filter((n): n is string => !!n))];
    const whatsappCount = Number(lead.whatsapp_count) || 0;
    const statusKey = resolveStatus(lead, booking, next, leadCalls.length);

    return {
      leadId: lead.id,
      name: lead.name,
      whatsappPhone: lead.whatsapp_phone || lead.phone,
      phone: lead.phone,
      altName: lead.alt_name || '',
      altPhone: lead.alt_phone || '',
      notes: lead.notes || '',
      source: lead.campaign_name || '',
      doctor: lead.doctor_name || '',
      // What actually got booked wins over what the upload assumed.
      service: booking?.service_name || lead.service_name || '',
      bookingNotes: booking?.notes || '',
      caseName: booking?.case_name || '',
      // The lifetime count comes along whenever the four columns cannot show every call.
      called: leadCalls.length === 0 ? 'لا' : leadCalls.length > Math.min(cycle.length, TRACKED_ATTEMPTS) ? `نعم (${leadCalls.length} محاولة)` : 'نعم',
      answered: leadCalls.length === 0 ? '' : answered ? 'نعم' : 'لا',
      attempts,
      whatsappContacted: whatsappCount > 0 ? (whatsappCount > 1 ? `✔ ${whatsappCount}` : '✔') : '',
      lastContact: lastCall ? splitCairo(lastCall.created_at).date : '',
      lastCallDirection: lastCall ? DIRECTION_LABELS[lastCall.direction ?? ''] ?? '' : '',
      lastCallDuration: lastCall && lastCall.duration_seconds != null ? formatDuration(lastCall.duration_seconds) : '',
      interest: INTEREST_LABELS[lead.status] ?? '',
      booked: booking ? 'نعم' : leadCalls.length ? 'لا' : '',
      appointmentDate: scheduled.date,
      appointmentTime: scheduled.time,
      statusKey,
      status: labels[statusKey],
      calledBy: callers.join('، '),
      rep: lead.rep_name || '',
    };
  });
}

/** Column order and headers for the Excel export, matching the sheet this replaces, in the company's words. */
export function exportColumns(t: Terms): [string, (r: WorksheetRow, i: number) => string | number][] {
  const clinic = t.booking === 'حجز';
  return [
    ['#', (_, i) => i + 1],
    ['الاسم', (r) => r.name],
    ['رقم الواتساب', (r) => r.whatsappPhone],
    ['رقم الهاتف', (r) => r.phone],
    ['مصدر الـ Lead', (r) => r.source],
    [clinic ? 'الخدمة المطلوبة' : `${t.service} مطلوب`, (r) => r.service],
    ['تم الاتصال؟', (r) => r.called],
    ['رد؟', (r) => r.answered],
    ['محاولة اتصال 1', (r) => r.attempts[0]],
    ['محاولة اتصال 2', (r) => r.attempts[1]],
    ['محاولة اتصال 3', (r) => r.attempts[2]],
    ['محاولة اتصال 4', (r) => r.attempts[3]],
    ['تواصل واتساب', (r) => r.whatsappContacted],
    ['تاريخ آخر اتصال', (r) => r.lastContact],
    ['اتجاه آخر مكالمة', (r) => r.lastCallDirection],
    ['مدة آخر مكالمة', (r) => r.lastCallDuration],
    ['اهتمام العميل', (r) => r.interest],
    [clinic ? 'حجز موعد؟' : `${t.booking}؟`, (r) => r.booked],
    ['تاريخ الموعد', (r) => r.appointmentDate],
    ['وقت الموعد', (r) => r.appointmentTime],
    ['اسم الحالة', (r) => r.caseName],
    [`ملاحظات ال${t.booking.replace(/^ال/, '')}`, (r) => r.bookingNotes],
    ['ملاحظات', (r) => r.notes],
    ['اسم آخر', (r) => r.altName],
    ['رقم آخر', (r) => r.altPhone],
    ['الحالة', (r) => r.status],
    ['قام بالاتصال', (r) => r.calledBy],
    ['الموظف المسؤول', (r) => r.rep],
    [`ال${t.unit.replace(/^ال/, '')}`, (r) => r.doctor],
  ];
}

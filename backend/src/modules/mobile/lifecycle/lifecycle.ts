import { Stamp, addDays, cairoDay, cairoDayOfStamp, toInstant } from '../../../common/clock/cairo-clock';
import { CallPolicy, DEFAULT_CALL_POLICY } from './call-policy';

/**
 * Lead follow-up lifecycle, ported from the legacy backend's lifecycle.js and kept as pure functions
 * of plain values (no database), so the rules can be exercised directly.
 *
 * A lead is worked for two days and then closed:
 *   day 1  - call twice
 *   day 2  - call twice more, if the first day got no answer
 *   after  - send the WhatsApp follow-up, then close the lead as unreachable
 *
 * The chase belongs to the LEAD, not to whoever holds it, and its "days" are the days somebody
 * actually rang, not calendar days or working days. A chased lead goes back into the pool at the end
 * of a day for whoever pulls it next, so the next rep must see the calls already made: every count is
 * floored at first_claimed_at and counts every rep's calls, and a "day" is a Cairo day with at least
 * one attempt on it. Nothing is stored as a counter: attempts are derived from the call history,
 * which is correct on every read and works retroactively.
 *
 * The one thing that cannot be derived is the WhatsApp message (it is sent from WhatsApp itself), so
 * the rep marking it is stored on the lead (`whatsapp_sent_at`).
 */

export const FOLLOW_UP_WINDOW_DAYS = 2;
export const CALLS_PER_DAY = 2;

/** Statuses governed by the cadence; a lead that expressed an opinion is on a different track. */
export const LIFECYCLE_STATUSES = ['new', 'no_answer'];
export const UNREACHABLE = 'unreachable';

export const NEXT_ACTION_LABELS = {
  call: 'اتصل',
  wait_tomorrow: 'انتهت مكالمات اليوم؛ تابع غدًا',
  whatsapp: 'لم يرد؛ أرسل له واتساب',
  close: 'اقفل الليد',
  release: 'انتهت المحاولات؛ سيعود الليد إلى المخزون تلقائيًا',
} as const;

export type NextActionName = keyof typeof NEXT_ACTION_LABELS;

export interface NextAction {
  action: NextActionName;
  label: string;
  dayIndex: number;
  callsLeftToday: number;
}

// ───────────────────────────── weekly days off ─────────────────────────────

export const WEEKLY_OFF_KEY = 'weekly_off_days';
export const DEFAULT_WEEKLY_OFF = [5]; // Friday

/** Reads the stored `weekly_off_days` setting (JSON array of 0..6); anything unusable falls back to the default. */
export function parseWeeklyOffDays(value: string | null | undefined): number[] {
  if (value == null) return DEFAULT_WEEKLY_OFF;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : DEFAULT_WEEKLY_OFF;
  } catch {
    return DEFAULT_WEEKLY_OFF;
  }
}

function toDayNumber(value: string | null): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const [, year, month, day] = match;
  return Math.floor(Date.UTC(+year, +month - 1, +day) / 86400000);
}

/** Whether a 'YYYY-MM-DD' day is one of the weekly days off. */
export function isWeeklyOff(dateStr: string, offDays: number[] = DEFAULT_WEEKLY_OFF): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return false;
  return offDays.includes(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay());
}

/** The last day the business was open before `dayStr`, skipping the weekly days off. */
export function previousWorkingDay(dayStr: string, offDays: number[] = DEFAULT_WEEKLY_OFF): string {
  let day = addDays(dayStr, -1);
  // Bounded: a business closed every day of the week would otherwise loop forever.
  for (let i = 0; i < 7 && isWeeklyOff(day, offDays); i += 1) day = addDays(day, -1);
  return day;
}

/**
 * How many *working* days have passed since a stamp, counting its own day as nought. Not the chase
 * clock (that is attemptDays); kept for surfaces that reason about the business calendar itself.
 */
export function dayIndexOf(createdAt: Stamp, now: Date = new Date(), offDays: number[] = DEFAULT_WEEKLY_OFF): number {
  const createdDay = cairoDayOfStamp(createdAt);
  const todayDay = cairoDay(now);
  const created = toDayNumber(createdDay);
  const today = toDayNumber(todayDay);
  if (created == null || today == null || today <= created) return 0;

  let index = 0;
  let day = createdDay as string;
  for (let i = 0; i < today - created; i += 1) {
    day = addDays(day, 1);
    if (!isWeeklyOff(day, offDays)) index += 1;
  }
  return index;
}

// ───────────────────────────── the decision ─────────────────────────────

export interface NextActionInput {
  createdAt: Stamp;
  status: string;
  whatsappSentAt?: Stamp;
  attemptsToday: number;
  attemptDays?: number;
  /**
   * Calls over the whole chase. When given, the chase ends on the number of calls (calls a day × days: «محاولة n من m»
   * reaching m), not on the number of days rung: two calls on two different days are two of four, not the end (the
   * person's rule, 2026-12-09). Absent: the original's day count.
   */
  attemptsTotal?: number;
  now?: Date;
  /** The company's rules; the original's (2 calls a day, 2 days, then close) when absent. */
  policy?: CallPolicy;
}

/**
 * What should the rep do with this lead right now. `createdAt` is only asked whether it exists: a
 * lead nobody has pulled yet (claimed_at null) has nothing to be told. The clock is `attemptDays`,
 * the distinct days this lead has been rung on by anyone, so a day nobody called is not a day of the
 * chase spent. `dayIndex` is the number of those days before today.
 */
export function nextAction({ createdAt, status, whatsappSentAt, attemptsToday, attemptDays = 0, attemptsTotal, policy = DEFAULT_CALL_POLICY }: NextActionInput): NextAction | null {
  if (!LIFECYCLE_STATUSES.includes(status)) return null;
  if (!createdAt) return null;

  const daysWithCalls = Math.max(0, attemptDays || 0);
  // Today is one of the counted days only once something was dialled on it.
  const dayIndex = attemptsToday > 0 ? Math.max(0, daysWithCalls - 1) : daysWithCalls;
  const max = policy.callsPerDay * policy.windowDays;
  const byCount = attemptsTotal !== undefined && attemptsTotal !== null;
  const leftInChase = byCount ? Math.max(0, max - (attemptsTotal || 0)) : Infinity;
  // The lead's last day (its days with calls before today reach the window's last one): every call left in the chase
  // may be made today, not just the day's share (the person's rule, 2026-12-12). A lead rung once yesterday and handed
  // back to the pool at closing time comes back today with the three calls it still has, not two of them.
  const lastDay = byCount && dayIndex >= policy.windowDays - 1;
  const callsLeftToday = lastDay ? leftInChase : Math.min(leftInChase, Math.max(0, policy.callsPerDay - (attemptsToday || 0)));
  // The chase is over once every call of it is made (counted), or, without a count, after the window's days of calls.
  const windowElapsed = byCount
    ? leftInChase === 0
    : dayIndex >= policy.windowDays || (dayIndex === policy.windowDays - 1 && callsLeftToday === 0);

  // The WhatsApp message is the last step of the chase, so it closes the lead, but only once the
  // calling window has actually elapsed: a message sent on day one is recorded and does not stand in
  // for the remaining calls.
  if (whatsappSentAt && windowElapsed) {
    // A company that lets finished leads come back does not ask the rep to close anything: the sweep releases it.
    const last = policy.finalAction === 'release' ? 'release' : 'close';
    return { action: last, label: NEXT_ACTION_LABELS[last], dayIndex, callsLeftToday: 0 };
  }
  if (windowElapsed) {
    return { action: 'whatsapp', label: NEXT_ACTION_LABELS.whatsapp, dayIndex, callsLeftToday: 0 };
  }
  if (callsLeftToday > 0) {
    return { action: 'call', label: NEXT_ACTION_LABELS.call, dayIndex, callsLeftToday };
  }
  // Today's quota is spent and the window has not elapsed, so there is a tomorrow.
  return { action: 'wait_tomorrow', label: NEXT_ACTION_LABELS.wait_tomorrow, dayIndex, callsLeftToday: 0 };
}

/** Closing as "تعذّر الوصول" needs this many attempts behind it, on at least this many days. */
export const CLOSE_MIN_ATTEMPTS = 4;
export const CLOSE_MIN_DAYS = 2;

/**
 * Why a lead may not be closed as "تعذّر الوصول" yet, or null when it may: four attempts on two
 * different days, the message sent, and the client never having answered. One function so the
 * server's refusal and the reason the app shows are the same words, decided the same way.
 */
export function closeReason(input: { status: string; attemptsTotal?: number; attemptDays?: number; whatsappSentAt?: Stamp; policy?: CallPolicy }): string | null {
  const { status, attemptsTotal, attemptDays, whatsappSentAt, policy = DEFAULT_CALL_POLICY } = input;
  const minAttempts = policy.callsPerDay * policy.windowDays;
  const minDays = policy.windowDays;
  if (status === UNREACHABLE) return 'الليد مغلق بالفعل';
  if (!LIFECYCLE_STATUSES.includes(status)) return 'ردّ هذا الليد عليك، فلا يُعد «تعذّر الوصول»';
  const attempts = attemptsTotal || 0;
  if (attempts < minAttempts) return `أجريت ${attempts} من ${minAttempts} مكالمات؛ أكمل المحاولات أولًا`;
  if ((attemptDays || 0) < minDays) return minDays === 2 ? 'كل المكالمات في يوم واحد؛ يُغلق بعد مكالمات اليوم الثاني' : `يجب توزيع المكالمات على ${minDays} أيام؛ الحالي ${attemptDays || 0}`;
  if (!whatsappSentAt) return 'ابعتله واتساب الأول وبعدين اقفله';
  return null;
}

// ───────────────────────────── attempts, derived from history ─────────────────────────────

/** One dated call event, by whom (the user id; absent on rows that do not say, which then count as one caller). */
export interface AttemptEvent {
  at: Stamp;
  user_id?: string | null;
}

export interface AttemptHistory {
  /** Recorded outcomes (call_results). `kind` defaults to 'lead'; only 'lead' rows count. */
  results: { at: Stamp; kind?: string | null; user_id?: string | null }[];
  /** The phone's own outbound dials (call log), as timestamps or with their caller. Only ever raises the count. */
  dials: (Stamp | AttemptEvent)[];
  /**
   * Calls started from the app (call_attempts): written the moment the rep taps «اتصل», before the phone rings, so the
   * count moves at once for everybody and the server can refuse a call over the day's limit.
   */
  starts?: AttemptEvent[];
  /** Start of the chase: earlier history is ignored. Null/undefined = no floor. */
  firstClaimedAt?: Stamp;
}

export interface AttemptSummary {
  today: number;
  total: number;
  days: number;
}

const isEvent = (d: Stamp | AttemptEvent): d is AttemptEvent => !!d && typeof d === 'object' && !(d instanceof Date) && 'at' in (d as any);

/**
 * Attempts on one lead: today's, over the whole chase, and the number of distinct Cairo days with at least one.
 * One call leaves up to three traces (the tap on «اتصل», the phone's log entry, the result the rep records), so for
 * each caller on each day the attempts are the highest of the three, never their sum. Different callers' calls are
 * different calls, so they add up: two calls by a colleague and two by this rep on the same day are four. Only
 * `kind = 'lead'` outcomes count: a reminder call is about an existing booking, and a 'manual' row is an outcome set
 * without a call.
 */
export function summarizeAttempts(history: AttemptHistory, now: Date = new Date()): AttemptSummary {
  const todayDay = cairoDay(now);
  const floor = history.firstClaimedAt ? toInstant(history.firstClaimedAt) : null;
  const afterFloor = (at: Date | null) => !!at && (!floor || at.getTime() >= floor.getTime());

  // day -> caller -> [outcomes, dials, starts]
  const byDay = new Map<string, Map<string, [number, number, number]>>();
  const bump = (at: Date, user: string | null | undefined, slot: 0 | 1 | 2) => {
    const day = cairoDay(at);
    const callers = byDay.get(day) ?? new Map<string, [number, number, number]>();
    byDay.set(day, callers);
    const key = user == null ? '' : String(user);
    const counts = callers.get(key) ?? [0, 0, 0];
    counts[slot] += 1;
    callers.set(key, counts);
  };
  for (const r of history.results) {
    const at = toInstant(r.at);
    if ((r.kind ?? 'lead') === 'lead' && afterFloor(at)) bump(at!, r.user_id, 0);
  }
  for (const d of history.dials) {
    const at = toInstant(isEvent(d) ? d.at : d);
    if (afterFloor(at)) bump(at!, isEvent(d) ? d.user_id : null, 1);
  }
  for (const s of history.starts ?? []) {
    const at = toInstant(s.at);
    if (afterFloor(at)) bump(at!, s.user_id, 2);
  }

  const onDay = (day: string) => {
    let n = 0;
    for (const c of byDay.get(day)?.values() ?? []) n += Math.max(...c);
    return n;
  };
  let total = 0;
  for (const day of byDay.keys()) total += onDay(day);
  return { today: onDay(todayDay), total, days: byDay.size };
}

// ───────────────────────────── decoration ─────────────────────────────

export interface LeadLike {
  id: string | number;
  status: string;
  claimed_at?: Stamp;
  whatsapp_sent_at?: Stamp;
  callCount?: number | string;
  [key: string]: any;
}

/**
 * Decorates lead rows with their attempts, next action and close reason. `historyById` carries each
 * lead's call history (loaded in one batched query by the caller); a lead without an entry has none.
 */
export function decorateLeads<T extends LeadLike>(leads: T[], historyById: Map<T['id'], AttemptHistory>, now: Date = new Date(), policy: CallPolicy = DEFAULT_CALL_POLICY) {
  return leads.map((lead) => {
    const a = summarizeAttempts(historyById.get(lead.id) ?? { results: [], dials: [] }, now);
    return {
      ...lead,
      // "اتصلنا به كام مرة" on the card comes from recorded outcomes alone, while the cadence line next
      // to it counts the phone's real dials as well; the card shows the larger of the two and the
      // un-boosted half travels as outcomeCount so a screen can say which number it is showing.
      ...(lead.callCount !== undefined
        ? { callCount: Math.max(Number(lead.callCount) || 0, a.total), outcomeCount: Number(lead.callCount) || 0 }
        : {}),
      attemptsToday: a.today,
      attemptsTotal: a.total,
      attemptDays: a.days,
      // the company's allowance: calls a day × days, before the WhatsApp step
      maxAttempts: policy.callsPerDay * policy.windowDays,
      nextAction: nextAction({
        createdAt: lead.claimed_at,
        status: lead.status,
        whatsappSentAt: lead.whatsapp_sent_at,
        attemptsToday: a.today,
        attemptDays: a.days,
        attemptsTotal: a.total,
        now,
        policy,
      }),
      // Null means "may be closed now"; otherwise the words the app shows in place of the button.
      closeReason: closeReason({
        status: lead.status,
        attemptsTotal: a.total,
        attemptDays: a.days,
        whatsappSentAt: lead.whatsapp_sent_at,
        policy,
      }),
    };
  });
}

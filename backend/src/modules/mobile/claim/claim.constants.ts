import { cairoDay, cairoDayRange, sqlStamp } from '../../../common/clock/cairo-clock';

/** Batch sizes the app offers. Anything else is refused rather than quietly rounded. */
export const CLAIM_BATCH_SIZES = [5, 10, 15];

/**
 * How many uncalled leads a rep may still be holding and still claim more. Zero: every lead of the current batch
 * needs an outcome before the next batch unlocks ("لم يرد" and "تعذر الوصول" are outcomes too, so nobody is stranded).
 */
export const CLAIM_HOLD_LIMIT = 0;
/** What an unrestricted account is told its hold limit is: a number no list reaches. */
export const UNRESTRICTED_HOLD_LIMIT = 1_000_000;

/** Statuses a lead can have while it sits in (or can return to) a doctor's pool. */
export const POOL_LEAD_STATUSES = ['new', 'no_answer'];

/**
 * Never called by anyone: the "new" half of a pool. Used to split the stock into fresh leads and chased ones on the website.
 */
export const FRESH_POOL_SQL =
  "l.owner_user_id IS NULL AND l.status = 'new' AND NOT EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.kind = 'lead')";

/** The hand-over reason the old «إرجاع للنظام» wrote (rep's calls on the lead today used up). Still read: such a return keeps the lead out of that day's pulls. */
export const REP_RETURN_REASON = 'day_done';
/** The hand-over reason of the system's return at the end of the working hours («رجع للمخزون (انتهى موعد العمل)»). */
export const WORK_END_REASON = 'work_end';
/** Returns that keep a lead out of every pull until the next Cairo day. */
export const SAME_DAY_BLOCK_REASONS = [REP_RETURN_REASON, WORK_END_REASON];

/**
 * What a pull hands out: every unowned lead still being chased. A lead still being chased (silent, with calls of its chase
 * left) goes back to the pool when the working hours end (PoolReturnService.workEnd, a 'work_end' hand-over; the rep no
 * longer returns it, the person's rule 2026-12-12) and waits there until the next Cairo day: nobody, its own rep included,
 * pulls it again the same day. The next day it is pulled alongside the new ones, with its call history kept, and gets the
 * calls left in its chase (on its last day all of them). A lead whose WhatsApp step is already done is not handed out:
 * it is waiting to be closed, or (policy `release`) to be recycled by the sweep.
 */
export function pullablePoolSql(now: Date = new Date()): string {
  const todayStart = sqlStamp(cairoDayRange(cairoDay(now)).start);
  const reasons = SAME_DAY_BLOCK_REASONS.map((r) => `'${r}'`).join(',');
  return (
    "l.owner_user_id IS NULL AND l.status IN ('new','no_answer') AND l.whatsapp_sent_at IS NULL" +
    ` AND NOT EXISTS (SELECT 1 FROM lead_handovers rh WHERE rh.company_id = l.company_id AND rh.lead_id = l.id AND rh.reason IN (${reasons}) AND rh.created_at >= '${todayStart}')`
  );
}

/** Company settings that move the claim window (Cairo hours); the defaults are the original's 10:00-22:00. */
export const CLAIM_OPEN_KEY = 'claim_open_hour';
export const CLAIM_CLOSE_KEY = 'claim_close_hour';
export const DEFAULT_CLAIM_OPEN_HOUR = 10;
export const DEFAULT_CLAIM_CLOSE_HOUR = 22;

/** The "مفيش شغل" confirmations: how many the owner asks for in a day, and how far apart. */
export const NO_WORK_REQUIRED = 5;
export const NO_WORK_GAP_MINUTES = 45;

/** A visit whose time is this long gone and still has no result is owed one (the original's VISIT_GRACE_MINUTES). */
export const VISIT_GRACE_MS = 120 * 60 * 1000;
/** The reminder call for a visit is owed from this long before it. */
export const REMINDER_HORIZON_MS = 24 * 60 * 60 * 1000;

/**
 * The one definition of "this lead has been worked since it landed on this rep", shared by the hold limit, the badge,
 * the «لم تتصل بهم» filter and the unworked-claims report: a result the rep recorded on it (a 'lead' call result) at or
 * after claimed_at. A call alone is not enough (the person's rule): a rep pulls a batch, calls each lead and sets its
 * result, and only then pulls again. A manual close is not work, and a result from before this rep received the lead
 * belongs to whoever had it then (claimed_at is restamped on every hand-over, but not when the rep reopens a lead they
 * already hold, so a client calling back does not make a worked lead look new).
 */
export const WORKED_SINCE_CLAIM_SQL =
  "EXISTS (SELECT 1 FROM call_results cw WHERE cw.company_id = l.company_id AND cw.lead_id = l.id AND cw.kind = 'lead' AND cw.created_at >= l.claimed_at)";

/**
 * What «متابعة لاحقة» holds (the person's rule, 2026-12-22): a client the call center postponed, or one who missed the visit
 * («لم يحضر»), and nothing else. A reminder `r` on a lead `l` is left out while the lead stands in another of the same rep's
 * lists: a live booking is in «الحجوزات» (a promise made before it was booked, or the call to confirm it, stays behind it), an
 * examined client is in «تم الكشف». Both are asked of the rep's own lists, so no lead leaves one without being in the other. A
 * lead closed since owes no call. The reminder itself is kept: a booking that is cancelled brings it back. A client examined
 * before and postponed by hand since has the status follow_up, and is listed. Shared by the list, its count, the claim
 * screen's todo and the phone's alarms.
 */
export const LATER_FOLLOWUP_SQL =
  "l.status NOT IN ('archived', 'not_interested', 'unreachable', 'won')" +
  " AND NOT EXISTS (SELECT 1 FROM bookings lb WHERE lb.company_id = r.company_id AND lb.lead_id = r.lead_id AND lb.status = 'scheduled' AND lb.reminder_owner_user_id = r.user_id)" +
  " AND NOT (l.status = 'examined' AND EXISTS (SELECT 1 FROM bookings eb WHERE eb.company_id = r.company_id AND eb.lead_id = r.lead_id AND eb.status = 'examined' AND (eb.booked_by_user_id = r.user_id OR eb.reminder_owner_user_id = r.user_id)))";

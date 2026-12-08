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

/**
 * What a pull hands out: every unowned lead still being chased. A lead that did not answer goes back to the pool at the
 * end of the day (PoolReturnService) and is pulled again the next day alongside the new ones, with its call history kept,
 * so the next rep gets the company's calls-per-day on it again until the follow-up days are used up. A lead whose WhatsApp
 * step is already done is not handed out: it is waiting to be closed, or (policy `release`) to be recycled by the sweep.
 */
export const PULLABLE_POOL_SQL = "l.owner_user_id IS NULL AND l.status IN ('new','no_answer') AND l.whatsapp_sent_at IS NULL";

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
 * The one definition of "this lead has been worked since it landed on this rep", shared by the hold limit, the badge
 * and the unworked-claims report: a real call ('lead') recorded at or after claimed_at. A manual close is not work, and a
 * call from before this rep received the lead belongs to whoever had it then (claimed_at is restamped on every hand-over).
 */
export const WORKED_SINCE_CLAIM_SQL =
  "EXISTS (SELECT 1 FROM call_results cw WHERE cw.company_id = l.company_id AND cw.lead_id = l.id AND cw.kind = 'lead' AND cw.created_at >= l.claimed_at)";

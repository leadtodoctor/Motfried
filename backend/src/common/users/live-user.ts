/**
 * «موظف متوقف»: an account whose user status is inactive or suspended (stopped from the accounts page, or closed by
 * the account exit / data merge). Such people are left out of every list of staff (pickers, filters, rosters and
 * per-person report rows); records they made keep their name. Only the accounts page still lists them, so they can
 * be turned back on.
 */
export const LIVE_USER_STATUSES_SQL = "('active','pending')";

/** SQL condition: the joined users row `alias` is not stopped. */
export const liveUser = (alias = 'u') => `${alias}.status IN ${LIVE_USER_STATUSES_SQL}`;

/** SQL condition: the user whose id is in column `userCol` is not stopped (for queries that don't join users). */
export const liveUserId = (userCol: string) =>
  `EXISTS (SELECT 1 FROM users live_u WHERE live_u.id = ${userCol} AND live_u.status IN ${LIVE_USER_STATUSES_SQL})`;

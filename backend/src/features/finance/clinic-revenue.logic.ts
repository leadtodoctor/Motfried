/**
 * «حسابات العيادات», the arithmetic only (no database), so it can be tested on its own.
 *
 * A unit pays on its billing day each month: the retainer, plus the case bonus for every case whose plan started from the
 * previous billing day up to the day before this one. The retainer starts with the first billing day after the deal began;
 * cases before the deal never count. After the deal stops, the next billing day carries the bonus of the cases up to the
 * stop and no retainer, and nothing follows it.
 */
export interface ClinicTerms { doctorId: number; retainer: number; caseBonus: number; billingDay: number; joinedOn: string | null; stoppedOn: string | null }
export interface Period { dueOn: string; from: string; to: string; casesFrom: string; casesTo: string; retainer: number }

const pad = (n: number) => String(n).padStart(2, '0');
export const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const shiftMonth = (month: string, by: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
export const plusDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
/** A month's billing date: the billing day, or the month's last day when the month is shorter. */
export const dueOnIn = (month: string, billingDay: number) => `${month}-${pad(Math.min(Math.max(1, billingDay), lastDayOf(month)))}`;

/** The collection a unit owes in a month, or null when there is none (before the deal, or after it stopped). */
export function periodFor(t: ClinicTerms, month: string): Period | null {
  const dueOn = dueOnIn(month, t.billingDay);
  const from = dueOnIn(shiftMonth(month, -1), t.billingDay);
  const to = plusDays(dueOn, -1);
  if (t.joinedOn && dueOn <= t.joinedOn) return null; // the first billing day after the deal began is the first collection
  if (t.stoppedOn && t.stoppedOn < from) return null; // stopped before this period began
  const casesFrom = t.joinedOn && t.joinedOn > from ? t.joinedOn : from;
  const stoppedIn = !!t.stoppedOn && t.stoppedOn <= to;
  const casesTo = stoppedIn ? t.stoppedOn! : to;
  return { dueOn, from, to, casesFrom, casesTo, retainer: stoppedIn ? 0 : t.retainer };
}

/** The cases a still-open period will hold at the pace so far (the days elapsed up to today, inclusive). */
export function projectCases(cases: number, p: Pick<Period, 'casesFrom' | 'casesTo'>, today: string): number {
  if (today > p.casesTo) return cases;
  if (today < p.casesFrom) return cases;
  const elapsed = daysBetween(p.casesFrom, today) + 1;
  const total = daysBetween(p.casesFrom, p.casesTo) + 1;
  return elapsed > 0 ? Math.round((cases * total) / elapsed) : cases;
}

export type CollectionState = 'collected' | 'due' | 'open';
export const stateOf = (collected: boolean, dueOn: string, today: string): CollectionState => (collected ? 'collected' : dueOn <= today ? 'due' : 'open');

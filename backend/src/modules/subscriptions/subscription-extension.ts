export type ExtensionUnit = 'day' | 'month' | 'year';

/** The longest a platform admin may extend in one go, per unit (10 years in all). */
export const EXTENSION_LIMITS: Record<ExtensionUnit, number> = { day: 3650, month: 120, year: 10 };

/**
 * `from` plus a calendar duration, in UTC. A month or year lands on the same day of the month, or on the last day
 * when that day does not exist (31 Jan + 1 month = 28/29 Feb, not 3 Mar).
 */
export function addDuration(from: Date, amount: number, unit: ExtensionUnit): Date {
  const d = new Date(from.getTime());
  if (unit === 'day') {
    d.setUTCDate(d.getUTCDate() + amount);
    return d;
  }
  const months = unit === 'year' ? amount * 12 : amount;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

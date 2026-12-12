import { DataSource, EntityManager } from 'typeorm';
import { cairoDateTime, cairoDay, cairoHour } from '../../../common/clock/cairo-clock';
import { CLAIM_CLOSE_KEY, CLAIM_OPEN_KEY, DEFAULT_CLAIM_CLOSE_HOUR, DEFAULT_CLAIM_OPEN_HOUR } from './claim.constants';

/**
 * The company's working hours (سياسة المكالمات ← مواعيد العمل), Cairo time. Outside them a Setter may not draw leads,
 * call them from the app, or record call results. An unrestricted account is never held to them.
 */
export interface WorkWindow {
  open: boolean;
  from: string;
  to: string;
  openHour: number;
  closeHour: number;
}

/** A call begun just before closing time can still be written up for this long after it. */
export const WORK_HOURS_GRACE_MS = 30 * 60 * 1000;
/** A result the app kept while offline is judged by when it was recorded, if that is no older than this. */
export const OFFLINE_RESULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const hh = (n: number) => `${String(n).padStart(2, '0')}:00`;

async function hourSetting(db: DataSource | EntityManager, companyId: string, key: string, fallback: number) {
  const rows: { value: string | null }[] = await db.query('SELECT value FROM spec_company_settings WHERE company_id = ? AND `key` = ? LIMIT 1', [companyId, key]);
  const raw = rows[0]?.value;
  const n = raw === undefined || raw === null || String(raw).trim() === '' ? NaN : Number(String(raw).trim());
  return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
}

/** Whether `at` falls inside the hours. An inverted or empty setting falls back to the defaults, never to "always closed". */
export function windowAt(openHour: number, closeHour: number, at: Date = new Date()): WorkWindow {
  let open = openHour;
  let close = closeHour;
  if (open >= close) {
    open = DEFAULT_CLAIM_OPEN_HOUR;
    close = DEFAULT_CLAIM_CLOSE_HOUR;
  }
  const hour = cairoHour(at);
  return { open: hour >= open && hour < close, from: hh(open), to: hh(close), openHour: open, closeHour: close };
}

export async function loadWorkWindow(db: DataSource | EntityManager, companyId: string, now: Date = new Date()): Promise<WorkWindow> {
  const open = await hourSetting(db, companyId, CLAIM_OPEN_KEY, DEFAULT_CLAIM_OPEN_HOUR);
  const close = await hourSetting(db, companyId, CLAIM_CLOSE_KEY, DEFAULT_CLAIM_CLOSE_HOUR);
  return windowAt(open, close, now);
}

/** Whether a member is free of the company's limits (the «حساب بلا قيود» switch). */
export async function isUnrestrictedMember(db: DataSource | EntityManager, companyId: string, userId: string): Promise<boolean> {
  const rows: { unrestricted: number | boolean }[] = await db.query('SELECT unrestricted FROM company_memberships WHERE company_id = ? AND user_id = ? LIMIT 1', [companyId, userId]);
  return !!Number(rows[0]?.unrestricted ?? 0);
}

/**
 * What the app is told: the hours, and whether this Setter may call now (always, for an unrestricted account).
 * `closesAt` is today's closing instant (ISO, UTC) and `serverNow` the server's clock, so the app can count down to the
 * close (and warn the rep before their «لم يرد» leads go back to the pool) without trusting the phone's clock or zone.
 * An unrestricted account has no close to count down to.
 */
export async function callWindowFor(db: DataSource | EntityManager, companyId: string, userId: string, now: Date = new Date()) {
  const w = await loadWorkWindow(db, companyId, now);
  const free = await isUnrestrictedMember(db, companyId, userId);
  const closesAt = free ? null : cairoDateTime(cairoDay(now), hh(w.closeHour)).toISOString();
  return { open: free || w.open, from: w.from, to: w.to, unrestricted: free, closesAt, serverNow: now.toISOString() };
}

/**
 * Why a call result may not be recorded at this time, or null when it may. Inside the hours (or up to half an hour after
 * closing, for a call begun just before it) is fine; a result the app recorded inside the hours while it was offline is
 * judged by the time it was recorded.
 */
export function outsideHoursReason(openHour: number, closeHour: number, now: Date, recordedAt: Date | null): string | null {
  const inside = (at: Date) => windowAt(openHour, closeHour, at).open || windowAt(openHour, closeHour, new Date(at.getTime() - WORK_HOURS_GRACE_MS)).open;
  if (inside(now)) return null;
  if (recordedAt && recordedAt.getTime() <= now.getTime() + 5 * 60 * 1000 && now.getTime() - recordedAt.getTime() <= OFFLINE_RESULT_MAX_AGE_MS && inside(recordedAt)) return null;
  const w = windowAt(openHour, closeHour, now);
  return `خارج مواعيد العمل: الاتصال وتسجيل النتائج من ${w.from} إلى ${w.to} بتوقيت القاهرة`;
}

/** 'HH:mm' (24h) as Arabic 12-hour text: '16:30' → '4:30 م'. null for an empty or malformed value. */
export function fmtTime(v: string | null | undefined): string | null {
  const m = /^(\d{2}):(\d{2})$/.exec(String(v ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${h < 12 ? 'ص' : 'م'}`;
}

/** The working hours the booking app falls back to when none are set. */
export const DEFAULT_WORK = { start: '09:00', end: '23:00' } as const;

/** «من 9:00 ص إلى 11:00 م» for a pair of bounds (each falling back to the default), or null when neither is set. */
export function workHoursText(start: string | null | undefined, end: string | null | undefined): string | null {
  if (!start && !end) return null;
  return `من ${fmtTime(start || DEFAULT_WORK.start)} إلى ${fmtTime(end || DEFAULT_WORK.end)}`;
}

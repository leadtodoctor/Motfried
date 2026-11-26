/** How often a linked Google Sheet is checked: the choices, their Arabic names, and the limits the API enforces (10 minutes to 24 hours). */

export const SYNC_MIN = 10;
export const SYNC_MAX = 1440;
export const DEFAULT_SYNC = 15;

export const SYNC_PRESETS: { minutes: number; label: string }[] = [
  { minutes: 10, label: 'كل 10 دقائق' },
  { minutes: 15, label: 'كل ربع ساعة' },
  { minutes: 30, label: 'كل نصف ساعة' },
  { minutes: 60, label: 'كل ساعة' },
  { minutes: 180, label: 'كل 3 ساعات' },
  { minutes: 360, label: 'كل 6 ساعات' },
  { minutes: 720, label: 'كل 12 ساعة' },
  { minutes: 1440, label: 'مرة في اليوم' },
];

export const validSync = (minutes: number) => Number.isInteger(minutes) && minutes >= SYNC_MIN && minutes <= SYNC_MAX;

/** "كل ربع ساعة", "كل ساعتين", "كل 45 دقيقة" … */
export function syncLabel(minutes: number): string {
  const preset = SYNC_PRESETS.find((p) => p.minutes === minutes);
  if (preset) return preset.label;
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return h === 2 ? 'كل ساعتين' : h <= 10 ? `كل ${h} ساعات` : `كل ${h} ساعة`;
  }
  return `كل ${minutes} دقيقة`;
}

/** Date and time in Cairo, for "last check" and "next check". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(d);
}

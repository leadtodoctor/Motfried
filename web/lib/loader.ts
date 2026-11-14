/** Pure helpers for the first-load screen (components/shell/LoadingScreen.tsx). */

export const LOADER_STORAGE_KEY = 'ltd-loader-seen';

/** The status lines shown one after another while the progress bar fills. */
export const LOADER_ITEMS = ['تحضير لوحة التحكم', 'تحميل العملاء', 'مزامنة الحجوزات', 'تجهيز المتابعات'] as const;

/** Which status line belongs to a progress value in [0, 1]: the lines share the bar equally and the last one stays. */
export function loaderItemFor(progress: number, count: number = LOADER_ITEMS.length): number {
  if (count <= 0) return -1;
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  return Math.min(count - 1, Math.floor(p * count));
}

/**
 * The next progress value for a frame. It chases `target` smoothly, and never passes `cap` until `minMs` have gone by
 * (so a fast connection still gets a readable loading phase, while a slow one is never reported as finished).
 */
export function nextProgress(current: number, target: number, dtMs: number, elapsedMs: number, minMs = 1500, cap = 0.9): number {
  const limit = elapsedMs < minMs ? Math.min(target, cap * Math.min(1, elapsedMs / minMs)) : target;
  const k = 1 - Math.exp(-Math.max(0, dtMs) / 240);
  const next = current + (limit - current) * k;
  return Math.min(1, Math.max(current, next));
}

/** "007%", "058%", "100%": the counter always has three digits so the box never changes width. */
export function loaderPercent(progress: number): string {
  const n = Math.round(Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0)) * 100);
  return `${String(n).padStart(3, '0')}%`;
}

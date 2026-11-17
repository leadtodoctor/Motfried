import { describe, expect, it } from 'vitest';
import { DEFAULT_SYNC, SYNC_PRESETS, syncLabel, validSync } from '../lib/sheet-sync';

describe('sheet sync intervals', () => {
  it('accepts whole minutes from 10 to 1440 only (what the API enforces)', () => {
    for (const m of [10, 15, 45, 1440]) expect(validSync(m)).toBe(true);
    for (const m of [0, 9, 1441, 12.5, NaN, -15]) expect(validSync(m)).toBe(false);
  });

  it('every ready choice is valid and the default is one of them', () => {
    for (const p of SYNC_PRESETS) expect(validSync(p.minutes)).toBe(true);
    expect(SYNC_PRESETS.some((p) => p.minutes === DEFAULT_SYNC)).toBe(true);
  });

  it('names the interval in Arabic', () => {
    expect(syncLabel(15)).toBe('كل ربع ساعة');
    expect(syncLabel(60)).toBe('كل ساعة');
    expect(syncLabel(120)).toBe('كل ساعتين');
    expect(syncLabel(240)).toBe('كل 4 ساعات');
    expect(syncLabel(45)).toBe('كل 45 دقيقة');
    expect(syncLabel(1440)).toBe('مرة في اليوم');
  });
});

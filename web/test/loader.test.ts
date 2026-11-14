import { describe, expect, it } from 'vitest';
import { LOADER_ITEMS, loaderItemFor, loaderPercent, nextProgress } from '../lib/loader';

describe('loaderItemFor', () => {
  it('walks through the lines as the bar fills and keeps the last one at the end', () => {
    const n = LOADER_ITEMS.length;
    expect(loaderItemFor(0)).toBe(0);
    expect(loaderItemFor(0.26)).toBe(1);
    expect(loaderItemFor(0.99)).toBe(n - 1);
    expect(loaderItemFor(1)).toBe(n - 1);
  });
  it('copes with nonsense', () => {
    expect(loaderItemFor(-5)).toBe(0);
    expect(loaderItemFor(NaN)).toBe(0);
    expect(loaderItemFor(0.5, 0)).toBe(-1);
  });
});

describe('loaderPercent', () => {
  it('always has three digits', () => {
    expect(loaderPercent(0)).toBe('000%');
    expect(loaderPercent(0.074)).toBe('007%');
    expect(loaderPercent(0.58)).toBe('058%');
    expect(loaderPercent(1)).toBe('100%');
    expect(loaderPercent(7)).toBe('100%');
    expect(loaderPercent(NaN)).toBe('000%');
  });
});

describe('nextProgress', () => {
  it('never goes backwards and never exceeds 1', () => {
    let p = 0;
    for (let t = 16; t < 5000; t += 16) {
      const n = nextProgress(p, 1, 16, t);
      expect(n).toBeGreaterThanOrEqual(p);
      expect(n).toBeLessThanOrEqual(1);
      p = n;
    }
    expect(p).toBeGreaterThan(0.99);
  });
  it('holds under the cap until the minimum time has passed, even when everything is ready', () => {
    let p = 0;
    for (let t = 16; t < 1400; t += 16) p = nextProgress(p, 1, 16, t);
    expect(p).toBeLessThanOrEqual(0.9);
  });
  it('does not finish while the page is still loading (target below 1)', () => {
    let p = 0;
    for (let t = 16; t < 10000; t += 16) p = nextProgress(p, 0.9, 16, t);
    expect(p).toBeLessThan(0.91);
  });
});

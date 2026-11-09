import { addDuration, EXTENSION_LIMITS } from './subscription-extension';

const d = (s: string) => new Date(s);

describe('addDuration', () => {
  it('adds days, months and years on the calendar', () => {
    expect(addDuration(d('2026-11-05T10:00:00Z'), 10, 'day').toISOString()).toBe('2026-11-15T10:00:00.000Z');
    expect(addDuration(d('2026-11-25T10:00:00Z'), 10, 'day').toISOString()).toBe('2026-12-05T10:00:00.000Z');
    expect(addDuration(d('2026-11-05T10:00:00Z'), 3, 'month').toISOString()).toBe('2027-02-05T10:00:00.000Z');
    expect(addDuration(d('2026-11-05T10:00:00Z'), 2, 'year').toISOString()).toBe('2028-11-05T10:00:00.000Z');
  });

  it('never spills into the next month', () => {
    expect(addDuration(d('2026-01-31T00:00:00Z'), 1, 'month').toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addDuration(d('2028-01-31T00:00:00Z'), 1, 'month').toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(addDuration(d('2028-02-29T00:00:00Z'), 1, 'year').toISOString()).toBe('2029-02-28T00:00:00.000Z');
  });

  it('does not change its input', () => {
    const from = d('2026-11-05T10:00:00Z');
    addDuration(from, 5, 'month');
    expect(from.toISOString()).toBe('2026-11-05T10:00:00.000Z');
  });

  it('caps each unit at 10 years', () => {
    expect(EXTENSION_LIMITS).toEqual({ day: 3650, month: 120, year: 10 });
  });
});

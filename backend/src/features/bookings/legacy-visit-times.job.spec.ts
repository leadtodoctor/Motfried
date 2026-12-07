import { correctedVisit, wallKey } from './legacy-visit-times.job';

describe('correctedVisit', () => {
  it('moves an imported visit (wall time stored as UTC) to its Cairo instant, winter and summer', () => {
    // 16:30 typed in the original app, stored as 16:30Z: Cairo read it as 18:30
    expect(correctedVisit(new Date('2026-11-05T16:30:00Z'), '2026-11-05 16:30')?.toISOString()).toBe('2026-11-05T14:30:00.000Z');
    // Egypt is on summer time in July (UTC+3)
    expect(correctedVisit(new Date('2026-07-05T16:30:00Z'), '2026-07-05 16:30')?.toISOString()).toBe('2026-07-05T13:30:00.000Z');
  });
  it('leaves a booking made in this system, and a corrected one, alone', () => {
    expect(correctedVisit(new Date('2026-11-05T14:30:00Z'), '2026-11-05 16:30')).toBeNull();
    expect(correctedVisit(new Date('2026-11-05T14:30:00Z'), null)).toBeNull();
  });
  it('reads the wall times the stories hold', () => {
    expect(wallKey('2026-11-05 16:30:00')).toBe('2026-11-05 16:30');
    expect(wallKey('2026-11-05T16:30')).toBe('2026-11-05 16:30');
    expect(wallKey('x')).toBeNull();
  });
});

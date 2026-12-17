import { cairoNow, SLOTS, slotProblem } from './meetings.service';

describe('meeting slots', () => {
  // 2026-12-17 15:10 in Cairo (UTC+2), a Thursday
  const at = new Date('2026-12-17T13:10:00Z');

  it('reads the time in Cairo', () => {
    expect(cairoNow(at)).toEqual({ day: '2026-12-17', time: '15:10' });
  });

  it('offers half hours from 10:00 to 20:00', () => {
    expect(SLOTS[0]).toBe('10:00');
    expect(SLOTS[SLOTS.length - 1]).toBe('20:00');
    expect(SLOTS).toContain('15:30');
  });

  it('accepts a coming time and refuses a past one, a Friday, a made-up time and a far day', () => {
    expect(slotProblem('2026-12-17', '15:30', at)).toBeNull();
    expect(slotProblem('2026-12-17', '15:00', at)).toMatch(/مضى/);
    expect(slotProblem('2026-12-16', '12:00', at)).toMatch(/مضى/);
    expect(slotProblem('2026-12-18', '12:00', at)).toMatch(/الجمعة/);
    expect(slotProblem('2026-12-19', '12:15', at)).toMatch(/ساعة/);
    expect(slotProblem('2026-02-30', '12:00', at)).toMatch(/يوم/);
    expect(slotProblem('2027-06-01', '12:00', at)).toMatch(/خلال/);
  });
});

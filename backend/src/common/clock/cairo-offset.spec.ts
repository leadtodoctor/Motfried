import { cairoDateTime, cairoDay, cairoParts, cairoWallStamp, TIME_ZONE } from './cairo-clock';

/** The clock keeps Cairo's offset per hour instead of asking Intl each time: it must say what Intl says at every instant. */
describe('Cairo offset', () => {
  const intl = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const byIntl = (at: Date) => intl.format(at).replace(',', '');

  it('agrees with Intl through both changes of the clock, second by second around them and across years', () => {
    // 2026: summer time from Friday 24 April 00:00 to Thursday 29 October 24:00
    for (const change of ['2026-04-23T22:00:00Z', '2026-10-29T21:00:00Z']) {
      const at = Date.parse(change);
      for (let s = -7300; s <= 7300; s += 1) {
        const d = new Date(at + s * 1000 + 999);
        if (cairoWallStamp(d) !== byIntl(d)) throw new Error(`${d.toISOString()}: ${cairoWallStamp(d)} is not ${byIntl(d)}`);
      }
    }
    for (let t = Date.UTC(2022, 0, 1); t < Date.UTC(2028, 0, 1); t += 37 * 60_000 * 13 + 1234) expect(cairoWallStamp(new Date(t))).toBe(byIntl(new Date(t)));
  });

  it('turns a day and an hour back into the same instant, before 1970 too', () => {
    for (const day of ['2026-04-24', '2026-04-25', '2026-10-30', '2026-12-25', '1969-07-20']) expect(cairoDay(cairoDateTime(day, '12:00'))).toBe(day);
  });

  it('refuses a date that is none', () => {
    expect(() => cairoParts(new Date(NaN))).toThrow(RangeError);
  });
});

import { dayFiguresOf } from './performance.service';

describe('dayFiguresOf (a day worked out from the synced lead calls)', () => {
  const at = (min: number) => Date.UTC(2026, 11, 15, 8, 0) + min * 60_000;

  it('is all zero with no calls', () => {
    expect(dayFiguresOf([])).toMatchObject({ answeredCount: 0, talkSeconds: 0, activeWorkSeconds: 0, lineSeconds: 0, workStartAt: undefined });
  });

  it('counts like the app: stretches join pauses of 15 minutes or less, on-line time counts overlaps once', () => {
    const f = dayFiguresOf([
      { direction: 'inbound', at: at(60), dur: 120 },
      { direction: 'outbound', at: at(0), dur: 60 },
      { direction: 'outbound', at: at(5), dur: 0 },
      { direction: 'missed', at: at(6), dur: 0 },
    ]);
    expect(f).toMatchObject({
      answeredCount: 1, noAnswerCount: 1, outgoingCount: 2, incomingCount: 1, missedCount: 1,
      talkSeconds: 180, incomingTalkSeconds: 120,
      activeWorkSeconds: 6 * 60 + 120, // 08:00–08:06, then 09:00–09:02
      lineSeconds: 60 + 120,
      workStartAt: new Date(at(0)).toISOString(), workEndAt: new Date(at(62)).toISOString(),
    });
  });
});

import { dueOnIn, periodFor, projectCases, stateOf } from './clinic-revenue.logic';

const base = { doctorId: 1, retainer: 5000, caseBonus: 500, billingDay: 10, joinedOn: null, stoppedOn: null };

describe('clinic revenue arithmetic', () => {
  it('a month pays on its billing day, for the cases from the last billing day to the day before', () => {
    expect(periodFor(base, '2026-11')).toEqual({ dueOn: '2026-11-10', from: '2026-10-10', to: '2026-11-09', casesFrom: '2026-10-10', casesTo: '2026-11-09', retainer: 5000 });
  });

  it('a billing day past the month\'s end falls on its last day', () => {
    expect(dueOnIn('2026-02', 31)).toBe('2026-02-28');
    expect(periodFor({ ...base, billingDay: 31 }, '2026-03')!.from).toBe('2026-02-28');
  });

  it('the first collection is the first billing day after the deal began, and earlier cases do not count', () => {
    const t = { ...base, joinedOn: '2026-10-20' };
    expect(periodFor(t, '2026-10')).toBeNull();
    expect(periodFor(t, '2026-11')).toMatchObject({ dueOn: '2026-11-10', casesFrom: '2026-10-20', retainer: 5000 });
    expect(periodFor({ ...base, joinedOn: '2026-11-10' }, '2026-11')).toBeNull();
  });

  it('after the deal stops, one last collection carries the bonus only, then nothing', () => {
    const t = { ...base, stoppedOn: '2026-10-25' };
    expect(periodFor(t, '2026-11')).toMatchObject({ dueOn: '2026-11-10', casesTo: '2026-10-25', retainer: 0 });
    expect(periodFor(t, '2026-12')).toBeNull();
  });

  it('projects an open period at the pace so far', () => {
    const p = { casesFrom: '2026-11-10', casesTo: '2026-12-09' }; // 30 days
    expect(projectCases(3, p, '2026-11-19')).toBe(9); // 10 days elapsed
    expect(projectCases(3, p, '2026-12-20')).toBe(3);
  });

  it('a collection is collected, due once its day has come, otherwise still open', () => {
    expect(stateOf(true, '2026-11-10', '2026-11-01')).toBe('collected');
    expect(stateOf(false, '2026-11-10', '2026-11-10')).toBe('due');
    expect(stateOf(false, '2026-11-10', '2026-11-09')).toBe('open');
  });
});

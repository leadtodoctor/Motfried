import { callPolicyError, DEFAULT_CALL_POLICY, maxAttempts, parseCallPolicy, type CallPolicy } from './call-policy';
import { closeReason, nextAction } from './lifecycle';

const NOW = new Date('2026-08-22T10:00:00Z');
const policy = (p: Partial<CallPolicy>): CallPolicy => ({ ...DEFAULT_CALL_POLICY, ...p });
const next = (over: Record<string, unknown>, p?: CallPolicy) =>
  nextAction({ createdAt: '2026-08-22 08:00', status: 'no_answer', attemptsToday: 0, attemptDays: 0, now: NOW, policy: p, ...over } as any);

describe('call policy parsing', () => {
  it('a company that never set it gets the original rules', () => {
    expect(parseCallPolicy(null)).toEqual(DEFAULT_CALL_POLICY);
    expect(parseCallPolicy('')).toEqual(DEFAULT_CALL_POLICY);
    expect(parseCallPolicy('not json')).toEqual(DEFAULT_CALL_POLICY);
    expect(maxAttempts(DEFAULT_CALL_POLICY)).toBe(4);
  });

  it('reads what was saved, and falls back field by field on bad values', () => {
    expect(parseCallPolicy(JSON.stringify({ callsPerDay: 3, windowDays: 4, finalAction: 'release', releaseAfterDays: 10 }))).toEqual({ callsPerDay: 3, windowDays: 4, finalAction: 'release', releaseAfterDays: 10 });
    expect(parseCallPolicy(JSON.stringify({ callsPerDay: 99, windowDays: 'x', finalAction: 'nope' }))).toEqual(DEFAULT_CALL_POLICY);
    expect(parseCallPolicy(JSON.stringify({ callsPerDay: '3' })).callsPerDay).toBe(3);
  });

  it('refuses out-of-range input in plain words', () => {
    const ok = { callsPerDay: 2, windowDays: 2, finalAction: 'unreachable', releaseAfterDays: 3 };
    expect(callPolicyError(ok)).toBeNull();
    expect(callPolicyError({ ...ok, callsPerDay: 0 })).toMatch(/المكالمات/);
    expect(callPolicyError({ ...ok, windowDays: 15 })).toMatch(/أيام/);
    expect(callPolicyError({ ...ok, finalAction: 'x' })).toMatch(/الحالة/);
    expect(callPolicyError({ ...ok, finalAction: 'release', releaseAfterDays: 0 })).toMatch(/عودة/);
    expect(callPolicyError({ ...ok, finalAction: 'unreachable', releaseAfterDays: 0 })).toBeNull();
  });
});

describe('the chase follows the company policy', () => {
  it('three calls a day: still calling after two, waiting after three', () => {
    const p = policy({ callsPerDay: 3 });
    expect(next({ attemptsToday: 2, attemptDays: 1 }, p)).toMatchObject({ action: 'call', callsLeftToday: 1 });
    expect(next({ attemptsToday: 3, attemptDays: 1 }, p)).toMatchObject({ action: 'wait_tomorrow' });
  });

  it('a longer window keeps the lead in the chase on day two', () => {
    const p = policy({ callsPerDay: 2, windowDays: 3 });
    expect(next({ attemptsToday: 2, attemptDays: 2 }, p)).toMatchObject({ action: 'wait_tomorrow' });
    expect(next({ attemptsToday: 2, attemptDays: 3 }, p)).toMatchObject({ action: 'whatsapp' });
  });

  it('one-day window: WhatsApp right after the day\'s calls', () => {
    expect(next({ attemptsToday: 2, attemptDays: 1 }, policy({ windowDays: 1 }))).toMatchObject({ action: 'whatsapp' });
  });

  it('after the message, the last step is the company\'s choice: close, or release', () => {
    const done = { attemptsToday: 2, attemptDays: 2, whatsappSentAt: '2026-08-22 09:00' };
    expect(next(done, policy({ finalAction: 'unreachable' }))).toMatchObject({ action: 'close' });
    expect(next(done, policy({ finalAction: 'release' }))).toMatchObject({ action: 'release' });
    expect(next(done)).toMatchObject({ action: 'close' });
  });

  it('closing as unreachable needs every call of the policy on every day of the window', () => {
    const base = { status: 'no_answer', whatsappSentAt: '2026-08-22 20:00' };
    const p = policy({ callsPerDay: 3, windowDays: 3 });
    expect(closeReason({ ...base, attemptsTotal: 8, attemptDays: 3, policy: p })).toMatch(/8 من 9/);
    expect(closeReason({ ...base, attemptsTotal: 9, attemptDays: 2, policy: p })).toMatch(/3 أيام/);
    expect(closeReason({ ...base, attemptsTotal: 9, attemptDays: 3, policy: p })).toBeNull();
    expect(closeReason({ ...base, attemptsTotal: 4, attemptDays: 2 })).toBeNull();
  });
});

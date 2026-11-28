import { describe, expect, it } from 'vitest';
import { callPolicyProblem, describePolicy, type CallPolicyForm } from '../lib/call-policy';

const limits = { callsPerDay: { min: 1, max: 10 }, windowDays: { min: 1, max: 14 }, releaseAfterDays: { min: 1, max: 90 } };
const form = (o: Partial<CallPolicyForm> = {}): CallPolicyForm => ({ callsPerDay: '2', windowDays: '2', finalAction: 'unreachable', releaseAfterDays: '3', openHour: '10', closeHour: '22', ...o });

describe('call policy form', () => {
  it('the original rules are valid', () => {
    expect(callPolicyProblem(form(), limits)).toBeNull();
  });

  it('says what is wrong, in the page\'s words', () => {
    expect(callPolicyProblem(form({ callsPerDay: '' }), limits)).toMatch(/المكالمات في اليوم/);
    expect(callPolicyProblem(form({ callsPerDay: '11' }), limits)).toMatch(/من 1 إلى 10/);
    expect(callPolicyProblem(form({ windowDays: '0' }), limits)).toMatch(/أيام المتابعة/);
    expect(callPolicyProblem(form({ windowDays: '1.5' }), limits)).toMatch(/أيام المتابعة/);
    expect(callPolicyProblem(form({ openHour: '22', closeHour: '10' }), limits)).toMatch(/ساعة النهاية/);
    expect(callPolicyProblem(form({ openHour: '10', closeHour: '10' }), limits)).toMatch(/ساعة النهاية/);
  });

  it('the release days only matter when the company releases', () => {
    expect(callPolicyProblem(form({ finalAction: 'unreachable', releaseAfterDays: '' }), limits)).toBeNull();
    expect(callPolicyProblem(form({ finalAction: 'release', releaseAfterDays: '' }), limits)).toMatch(/العودة للسحب/);
    expect(callPolicyProblem(form({ finalAction: 'release', releaseAfterDays: '7' }), limits)).toBeNull();
  });

  it('describes the policy as sentences the owner can check', () => {
    const lines = describePolicy(form({ callsPerDay: '2', windowDays: '2' }));
    expect(lines[0]).toContain('10:00 إلى 22:00');
    expect(lines[1]).toContain('مرتين في اليوم على مدى يومين');
    expect(lines[1]).toContain('4 مكالمة');
    expect(lines[3]).toContain('تعذّر الوصول');
    const release = describePolicy(form({ callsPerDay: '3', windowDays: '1', finalAction: 'release', releaseAfterDays: '5' }));
    expect(release[1]).toContain('3 مرات في اليوم على مدى يوم واحد');
    expect(release[3]).toContain('بعد 5 أيام');
    expect(release[3]).toContain('يعود للمخزون');
  });

  it('keeps calls with no lead for the number of days the company chose (0 keeps them)', () => {
    expect(callPolicyProblem(form({ retentionDays: '0' }), limits)).toBeNull();
    expect(callPolicyProblem(form({ retentionDays: '30' }), limits)).toBeNull();
    expect(callPolicyProblem(form({ retentionDays: '400' }), limits)).toMatch(/مدة الاحتفاظ/);
    expect(callPolicyProblem(form({ retentionDays: '-1' }), limits)).toMatch(/مدة الاحتفاظ/);
    expect(describePolicy(form({ retentionDays: '30' })).at(-1)).toContain('بعد 30 أيام');
    expect(describePolicy(form()).at(-1)).toContain('تُحفظ دائمًا');
  });
});

import { describe, expect, it } from 'vitest';
import { EMPTY_OVERDUE_FILTERS, followupQuery, overdueQuery, followupTabs, itemMatches, reasonLabel, tabNote, transferNote, type FollowupItem } from '../lib/followups';
import { CLINIC_TERMS } from '../lib/terms';

const item = (over: Partial<FollowupItem> = {}): FollowupItem => ({
  id: 1, lead_id: 1, lead_name: 'هبة محمد', lead_phone: '01001234567', alt_name: null, alt_phone: null, notes: 'تريد الصبح', status: 'no_answer',
  doctor_name: 'د. سارة', service_name: 'تقويم', rep_id: 'u', rep_name: 'Rep One', at: '2026-11-03 10:00', ...over,
});

describe('follow-ups board', () => {
  it('only the appointment tabs send dates', () => {
    const f = { from: '2026-11-03', to: '2026-11-04', owner: 'u1' };
    expect(followupQuery('scheduled', f, true)).toBe('?kind=scheduled&from=2026-11-03&to=2026-11-04&owner=u1');
    expect(followupQuery('untouched', f, false)).toBe('?kind=untouched&owner=u1');
    expect(followupTabs(CLINIC_TERMS).filter((x) => x.dated).map((x) => x.kind)).toEqual(['scheduled', 'bookings']);
  });

  it('names the system\'s own calls and the rep\'s promises', () => {
    expect(reasonLabel(null, CLINIC_TERMS)).toBe('وعد الموظف');
    expect(reasonLabel('no_show', CLINIC_TERMS)).toBe('لم يحضر الكشف، تواصل معه واحجز موعدًا جديدًا');
    expect(reasonLabel('no_show', { ...CLINIC_TERMS, attended: 'أُنشئت المعاينة', booking: 'معاينة' })).toContain('لم يحضر المعاينة');
  });

  it('says what a tab is and what a transfer moves', () => {
    expect(tabNote('scheduled', [item({ overdue: true }), item({ id: 2 })], CLINIC_TERMS)).toContain('2 متابعة في المدة المختارة — 1 فات موعدها');
    expect(transferNote('bookings', 'Rep Two', CLINIC_TERMS)).toContain('مكالمة التذكير فقط');
    expect(transferNote('untouched', 'Rep Two', CLINIC_TERMS)).toContain('نفسه سيُنقل إلى Rep Two');
  });

  it('searches every column of the tab, numbers however pasted', () => {
    expect(itemMatches(item(), 'هبه')).toBe(true);
    expect(itemMatches(item(), 'تقويم')).toBe(true);
    expect(itemMatches(item(), '+20 100 123 4567')).toBe(true);
    expect(itemMatches(item(), 'تبييض')).toBe(false);
  });
});

describe('overdue query', () => {
  it('leaves out blanks, page 1 and the default page size', () => {
    expect(overdueQuery(EMPTY_OVERDUE_FILTERS, { q: '  ', page: 1, limit: 50 })).toBe('');
  });
  it('sends every filter, the trimmed words, a later page and another size', () => {
    expect(overdueQuery({ owner: 'u1', doctor_id: '3', campaign_id: '9', reason: 'no_show', from: '2026-12-01', to: '2026-12-15' }, { q: ' هدى ', page: 2, limit: 100 }))
      .toBe('?owner=u1&doctor_id=3&campaign_id=9&reason=no_show&from=2026-12-01&to=2026-12-15&q=%D9%87%D8%AF%D9%89&page=2&limit=100');
  });
});

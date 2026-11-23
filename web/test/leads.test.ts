import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, eventText, LEAD_STATUSES, leadQuery, statusLabel, STATUS_COLOR } from '../lib/leads';
import { CLINIC_TERMS } from '../lib/terms';

const kitchens = { ...CLINIC_TERMS, unit: 'فرع', booking: 'معاينة', bookings: 'المعاينات', attended: 'أُنشئت المعاينة', status_booked: 'تم حجز المعاينة', status_examined: 'تمت المعاينة' };

describe('leads page wording', () => {
  it('a clinic reads the original\'s status labels; another industry its own words', () => {
    expect(statusLabel('booked', CLINIC_TERMS)).toBe('تم الحجز');
    expect(statusLabel('examined', CLINIC_TERMS)).toBe('تم الكشف');
    expect(statusLabel('booked', kitchens)).toBe('تم حجز المعاينة');
    expect(statusLabel('examined', kitchens)).toBe('تمت المعاينة');
    // a company's own name for a status wins; an unknown stored value shows as it is
    expect(statusLabel('no_answer', { ...CLINIC_TERMS, status_no_answer: 'ما ردّش' })).toBe('ما ردّش');
    expect(statusLabel('weird', CLINIC_TERMS)).toBe('weird');
    for (const s of LEAD_STATUSES) expect(STATUS_COLOR[s], s).toMatch(/^var\(--/);
  });

  it('filters become the API query; empty ones are left out; the counts drop the status and the page', () => {
    expect(leadQuery(EMPTY_FILTERS)).toBe('?limit=50&offset=0');
    const f = { ...EMPTY_FILTERS, q: ' هبة ', status: 'new', owner: 'none', doctor_id: '3', page: 3 };
    expect(leadQuery(f)).toBe(`?q=${encodeURIComponent('هبة')}&status=new&owner=none&doctor_id=3&limit=50&offset=100`);
    expect(leadQuery(f, { withStatus: false, paged: false })).toBe(`?q=${encodeURIComponent('هبة')}&owner=none&doctor_id=3`);
  });

  it('the timeline in plain Arabic', () => {
    expect(eventText({ at: '', kind: 'created', source: 'manual_admin' }, CLINIC_TERMS)).toBe('سُجِّل (أُضيف يدويًا)');
    expect(eventText({ at: '', kind: 'handover', from: null, to: 'منى' }, CLINIC_TERMS)).toBe('نُقل لـمنى');
    expect(eventText({ at: '', kind: 'handover', from: 'منى', to: null }, CLINIC_TERMS)).toBe('رجع للمخزون من منى');
    expect(eventText({ at: '', kind: 'call_result', outcome: 'interested', by: 'منى' }, CLINIC_TERMS)).toBe('نتيجة مكالمة: مهتم — منى');
  });
});

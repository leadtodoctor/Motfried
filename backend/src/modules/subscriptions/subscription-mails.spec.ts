import { reminderMail, reminderStage } from './subscription-mails';
import { PriceInterval } from '../plan-prices/entities/plan-price.entity';

describe('reminderStage', () => {
  const end = new Date('2027-02-01T10:00:00Z');
  const month = new Date('2027-01-01T10:00:00Z');
  const at = (iso: string) => reminderStage(month, end, new Date(iso));

  it('is due at 7, 3 and 1 days before the end, and once it ended', () => {
    expect(at('2027-01-24T10:00:00Z')).toBeNull();
    expect(at('2027-01-25T10:00:00Z')).toBe('7d');
    expect(at('2027-01-29T08:00:00Z')).toBe('3d');
    expect(at('2027-01-31T20:00:00Z')).toBe('1d');
    expect(at('2027-02-01T10:00:01Z')).toBe('ended');
    expect(at('2027-02-04T10:00:00Z')).toBeNull();
  });

  it('counts calendar days in Cairo', () => {
    // 23:30 UTC on the 28th is already the 29th in Cairo: three days left, not four
    expect(at('2027-01-28T23:30:00Z')).toBe('3d');
  });

  it('a 7-day trial is not told it ends in 7 days on the day it starts', () => {
    const start = new Date(end.getTime() - 7 * 864e5);
    expect(reminderStage(start, end, start)).toBeNull();
    expect(reminderStage(start, end, new Date('2027-01-29T12:00:00Z'))).toBe('3d');
  });
});

it('a company name is escaped in the html', () => {
  const m = reminderMail({ name: 'أحمد', company: '<b>x</b>', stage: '3d', end: new Date('2027-02-01T10:00:00Z'), now: new Date('2027-01-29T10:00:00Z'), trial: false, plan: 'الأساسية', price: { amount: '999.00', currency: 'EGP', interval: PriceInterval.MONTH }, billingUrl: 'https://x.test/billing' });
  expect(m.html).not.toContain('<b>x</b>');
  expect(m.subject).toContain('بعد 3 أيام');
  expect(m.text).toContain('999 ج.م شهريًا');
});

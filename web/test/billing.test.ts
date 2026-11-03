import { describe, expect, it } from 'vitest';
import { featureLines, formatDate, formatMoney, NEEDS_PAYMENT, payablePrices, periodLine, STATE_INFO, type Plan } from '../lib/billing';

describe('billing wording', () => {
  it('every state the API can report has a label, a tone and a sentence', () => {
    for (const s of ['trial', 'active', 'past_due', 'payment_pending', 'payment_failed', 'expired', 'cancelled', 'suspended', 'none'] as const) {
      expect(STATE_INFO[s].label.length, s).toBeGreaterThan(0);
      expect(STATE_INFO[s].text.length, s).toBeGreaterThan(0);
    }
    expect(NEEDS_PAYMENT).toContain('expired');
    expect(NEEDS_PAYMENT).not.toContain('active');
  });

  it('money and dates in the dashboard\'s Latin digits, Cairo calendar days', () => {
    expect(formatMoney('299.00', 'EGP')).toBe('299 ج.م');
    expect(formatMoney(25000.5, 'USD')).toBe('25,000.5 $');
    expect(formatDate('2026-12-01T22:30:00.000Z')).toBe('2 ديسمبر 2026'); // 00:30 on the 2nd in Cairo (UTC+2)
    expect(formatDate(null)).toBe('—');
    expect(formatDate({} as any)).toBe('—'); // what the API used to send for every date
  });

  it('plan limits in plain words; unknown keys still shown', () => {
    expect(featureLines({ max_users: 20, max_calls_per_month: 25000, custom_reports: true, sla: '24h', off: false })).toEqual([
      'حتى 20 مستخدم',
      '25,000 مكالمة في الشهر',
      'custom_reports',
      'sla: 24h',
    ]);
    expect(featureLines(null)).toEqual([]);
  });

  it('the period line says what happens next', () => {
    const end = '2026-12-01T10:00:00.000Z';
    expect(periodLine({ state: 'active', current_period_end: end } as any)).toMatch(/^بيتجدد 1 ديسمبر 2026$/);
    expect(periodLine({ state: 'active', current_period_end: end, cancel_at_period_end: true } as any)).toMatch(/^التجديد ملغي/);
    expect(periodLine({ state: 'past_due', grace_until: end } as any)).toMatch(/فترة السماح/);
    expect(periodLine({ state: 'expired', current_period_end: end } as any)).toMatch(/^انتهى/);
    expect(periodLine({ state: 'none' } as any)).toBeNull();
  });

  it('only active prices are offered, monthly first', () => {
    const plan = { plan_prices: [
      { id: 'y', amount: '2990', currency: 'EGP', interval: 'year', is_active: true },
      { id: 'off', amount: '1', currency: 'EGP', interval: 'month', is_active: false },
      { id: 'm', amount: '299', currency: 'EGP', interval: 'month', is_active: true },
    ] } as unknown as Plan;
    expect(payablePrices(plan).map((p) => p.id)).toEqual(['m', 'y']);
  });
});

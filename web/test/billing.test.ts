import { describe, expect, it } from 'vitest';
import { availableIntervals, bestYearlySaving, comparisonRows, displayToFeatures, orderPlans, planDisplay, priceFor, yearlySavingPercent, featureLines, formatDate, formatMoney, NEEDS_PAYMENT, payablePrices, periodLine, STATE_INFO, type Plan } from '../lib/billing';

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

  it('plan limits in plain words; unknown keys still shown; limits the server never applied are hidden', () => {
    expect(featureLines({ max_users: 20, max_calls_per_month: 25000, max_lead_sources: 3, max_contacts_per_month: 900, custom_reports: true, sla: '24h', off: false })).toEqual([
      'حتى 20 مستخدم',
      'custom_reports',
      'sla: 24h',
    ]);
    expect(featureLines(null)).toEqual([]);
  });

  it('the period line says what happens next', () => {
    const end = '2026-12-01T10:00:00.000Z';
    expect(periodLine({ state: 'active', current_period_end: end } as any)).toMatch(/^يتجدد 1 ديسمبر 2026$/);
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

describe('pricing cards', () => {
  const mk = (id: string, m: number | null, y: number | null, features: Record<string, unknown> | null = null, active = true) =>
    ({
      id, name: id, description: null, features, is_active: active,
      plan_prices: [
        ...(m != null ? [{ id: `${id}-m`, amount: String(m), currency: 'EGP', interval: 'month', is_active: true }] : []),
        ...(y != null ? [{ id: `${id}-y`, amount: String(y), currency: 'EGP', interval: 'year', is_active: true }] : []),
      ],
    }) as unknown as Plan;

  it('the admin\'s display block never leaks into the limit lines', () => {
    expect(featureLines({ max_users: 5, _display: { tagline: 'x', popular: true, bullets: ['a'] } })).toEqual(['حتى 5 مستخدم']);
  });

  it('reads and writes the display block, dropping empties', () => {
    expect(planDisplay(null)).toEqual({ tagline: '', popular: false, bullets: [] });
    expect(planDisplay({ _display: { tagline: ' للبداية ', popular: true, bullets: ['  أ ', '', 3] } })).toEqual({ tagline: 'للبداية', popular: true, bullets: ['أ'] });
    expect(displayToFeatures({ tagline: ' ', popular: false, bullets: ['', ' '] })).toBeUndefined();
    expect(displayToFeatures({ tagline: 'x', bullets: [' a '] })).toEqual({ tagline: 'x', popular: false, bullets: ['a'] });
  });

  it('offers only intervals some plan is sold for, and the yearly saving against twelve months', () => {
    expect(availableIntervals([mk('a', 100, null), mk('b', 200, null)])).toEqual(['month']);
    expect(availableIntervals([mk('a', 100, 1000)])).toEqual(['month', 'year']);
    expect(yearlySavingPercent(mk('a', 100, 1000))).toBe(17);
    expect(yearlySavingPercent(mk('a', 100, 1200))).toBe(0);
    expect(yearlySavingPercent(mk('a', 100, null))).toBe(0);
    expect(bestYearlySaving([mk('a', 100, 1200), mk('b', 100, 900)])).toBe(25);
    expect(priceFor(mk('a', 100, 1000), 'year')?.id).toBe('a-y');
  });

  it('orders plans cheapest first by monthly equivalent, unpriced last', () => {
    const ids = orderPlans([mk('pro', 500, null), mk('none', null, null), mk('yearly-only', null, 2400), mk('basic', 100, null)]).map((p) => p.id);
    expect(ids).toEqual(['basic', 'yearly-only', 'pro', 'none']);
  });

  it('comparison rows only for limits some plan sets; unset means no limit', () => {
    const rows = comparisonRows([mk('a', 1, null, { max_users: 5 }), mk('b', 2, null, { max_users: 50, max_doctors: 10, max_calls_per_month: 1000 }), mk('c', 3, null, { max_users: -1 })]);
    expect(rows.map((r) => r.key)).toEqual(['max_users', 'max_doctors']);
    expect(rows[0].cells).toEqual(['5', '50', 'دون حد']);
    expect(rows[1].cells).toEqual(['دون حد', '10', 'دون حد']);
  });
});

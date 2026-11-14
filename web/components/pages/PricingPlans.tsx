'use client';

import { useState } from 'react';
import {
  availableIntervals,
  bestYearlySaving,
  comparisonRows,
  featureLines,
  formatMoney,
  orderPlans,
  planDisplay,
  priceFor,
  yearlySavingPercent,
  type Plan,
  type PlanPrice,
} from '../../lib/billing';

const INTERVAL_LABEL = { month: 'شهري', year: 'سنوي' } as const;

/**
 * Pricing cards, driven entirely by the plans the platform admin created: a monthly/yearly switch (only the
 * intervals some plan is sold for), one card per plan with its tagline, price, bullets and limits, a
 * "الأكثر اختيارًا" highlight the admin sets, and a limits comparison table. Paying stays with the caller.
 */
export function PricingPlans({
  plans,
  currentPriceId,
  canPay,
  busyKey,
  onPay,
}: {
  plans: Plan[];
  /** The plan price the company is on now, if any. */
  currentPriceId?: string;
  canPay: boolean;
  /** `${priceId}` of the payment being started, to show progress and lock the others. */
  busyKey: string | null;
  onPay: (plan: Plan, price: PlanPrice) => void;
}) {
  const intervals = availableIntervals(plans);
  const [interval, setIntervalState] = useState<'month' | 'year'>(intervals[0] ?? 'month');
  const active = intervals.includes(interval) ? interval : intervals[0] ?? 'month';

  const ordered = orderPlans(plans);
  // A plan without a price for the chosen interval falls back to the one it has, so no plan disappears from the page.
  const shown = ordered.map((plan) => {
    const price = priceFor(plan, active) ?? priceFor(plan, active === 'month' ? 'year' : 'month');
    return { plan, price, fallback: !!price && price.interval !== active };
  });
  const saving = bestYearlySaving(plans);
  const rows = comparisonRows(ordered);

  return (
    <div className="pricing">
      {intervals.length > 1 && (
        <div className="pricing-switch-wrap">
          <div className="pricing-switch" role="radiogroup" aria-label="فترة الدفع" data-active={active}>
            <span className="pricing-switch-thumb" aria-hidden="true" />
            {intervals.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={active === i} className={active === i ? 'on' : ''} onClick={() => setIntervalState(i)}>
                {INTERVAL_LABEL[i]}
              </button>
            ))}
          </div>
          {saving > 0 && <span className="pricing-save">وفّر حتى {saving}% بالاشتراك السنوي</span>}
        </div>
      )}

      <div className="pricing-grid">
        {shown.map(({ plan, price, fallback }) => {
          const d = planDisplay(plan.features);
          const lines = [...d.bullets, ...featureLines(plan.features)];
          const current = !!price && [...(plan.plan_prices ?? [])].some((p) => p.id === currentPriceId);
          const save = active === 'year' ? yearlySavingPercent(plan) : 0;
          const yearly = price?.interval === 'year';
          return (
            <article key={plan.id} className={`pricing-card${d.popular ? ' popular' : ''}${current ? ' current' : ''}`}>
              {(d.popular || current) && <span className="pricing-flag">{current ? 'باقتك الحالية' : 'الأكثر اختيارًا'}</span>}
              <h4 className="pricing-name">{plan.name}</h4>
              {(d.tagline || plan.description) && <p className="pricing-tagline">{d.tagline || plan.description}</p>}

              <div className="pricing-price">
                {price ? (
                  <>
                    <span className="pricing-amount">{formatMoney(yearly ? Number(price.amount) / 12 : price.amount, price.currency)}</span>
                    <span className="pricing-per">/ شهر</span>
                  </>
                ) : (
                  <span className="pricing-amount muted">غير متاح</span>
                )}
              </div>
              <p className="pricing-billed">
                {price
                  ? yearly
                    ? `تُدفع ${formatMoney(price.amount, price.currency)} سنويًا${save > 0 ? ` · توفير ${save}%` : ''}`
                    : 'تُدفع شهريًا'
                  : 'لا يوجد سعر لهذه الباقة بعد'}
                {fallback && price ? ` (متاحة ${price.interval === 'year' ? 'سنويًا' : 'شهريًا'} فقط)` : ''}
              </p>

              {price && canPay && (
                <button type="button" className={current ? 'pricing-cta' : 'pricing-cta primary'} disabled={busyKey !== null} onClick={() => onPay(plan, price)}>
                  {busyKey === price.id ? 'جاري التحويل…' : current ? 'جدّد الاشتراك' : 'اشترك الآن'}
                </button>
              )}

              {lines.length > 0 && (
                <ul className="pricing-features">
                  {lines.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </div>

      {rows.length > 0 && ordered.length > 1 && (
        <div className="pricing-compare">
          <h4>قارن بين الباقات</h4>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th />
                  {ordered.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}</td>
                    {r.cells.map((c, i) => (
                      <td key={i}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

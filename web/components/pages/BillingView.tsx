'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  featureLines,
  formatDate,
  formatMoney,
  INTERVAL,
  NEEDS_PAYMENT,
  PAYMENT_STATUS,
  payablePrices,
  periodLine,
  PROVIDER_LABEL,
  REQUEST_STATUS,
  STATE_INFO,
  type ManualPaymentRequest,
  type Payment,
  type PaymentMethods,
  type Plan,
  type PlanPrice,
  type SubscriptionStatus,
  type Tone,
} from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={`badge tone-${tone}`}>{children}</span>;

type PayMethod = 'instapay' | 'paymob' | 'stripe';

/**
 * الاشتراك والدفع: a new SaaS page (no original to copy), built from the dashboard's tokens and components.
 * The order follows what the owner needs next: the state of the subscription, then how to pay, then history.
 */
export function BillingView({
  status: initialStatus,
  plans,
  requests: initialRequests,
  payments,
  methods,
  canManage,
  loadErrors,
  checkout,
  provider,
}: {
  status: SubscriptionStatus;
  plans: Plan[];
  requests: ManualPaymentRequest[];
  payments: Payment[];
  methods: PaymentMethods;
  /** billing.manage: pay and cancel. billing.view alone only reads. */
  canManage: boolean;
  loadErrors: string[];
  /** ?checkout=success|cancelled, set by the provider's return URL. Display only. */
  checkout?: string;
  provider?: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [requests, setRequests] = useState(initialRequests);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  const info = STATE_INFO[status.state] ?? STATE_INFO.none;
  const needsPayment = NEEDS_PAYMENT.includes(status.state);
  const pending = requests.filter((r) => r.status === 'pending_verification');
  const priceById = new Map(plans.flatMap((p) => p.plan_prices.map((pp) => [pp.id, { plan: p, price: pp }] as const)));

  const available = [
    methods.instapay ? { id: 'instapay' as const, label: 'InstaPay', hint: 'تحويل ثم تأكيد يدوي' } : null,
    methods.paymob?.enabled ? { id: 'paymob' as const, label: 'بطاقة (Paymob)', hint: 'دفعة واحدة لكل فترة' } : null,
    methods.stripe?.enabled ? { id: 'stripe' as const, label: 'بطاقة (Stripe)', hint: 'تجديد تلقائي' } : null,
  ].filter((m): m is { id: PayMethod; label: string; hint: string } => m !== null);
  const [method, setMethod] = useState<PayMethod | null>(available[0]?.id ?? null);
  const [starting, setStarting] = useState<string | null>(null);
  const selected = available.some((m) => m.id === method) ? method : available[0]?.id ?? null;
  const canPay = canManage && !!selected && status.state !== 'suspended';

  async function refresh() {
    const [s, r] = await Promise.all([
      apiRequest<SubscriptionStatus>('/subscriptions/status'),
      apiRequest<ManualPaymentRequest[]>('/billing/manual-requests'),
    ]);
    setStatus(s);
    setRequests(r);
    router.refresh(); // the banner and the menu follow the new state
  }

  async function payInstapay(plan: Plan, price: PlanPrice) {
    const ip = methods.instapay!;
    const amount = formatMoney(price.amount, price.currency);
    const target = ip.address ? `${ip.address}${ip.account_name ? ` — ${ip.account_name}` : ''}` : ip.account_name ?? 'حساب InstaPay بتاعنا';
    await openDialog({
      title: `ادفع ${plan.name}`,
      sub:
        `حوّل ${amount} (${INTERVAL[price.interval].every}) على InstaPay إلى:\n${target}\n\n` +
        'بعد التحويل اكتب رقم العملية اللي ظهرلك في التطبيق. هنراجعها ونفعّل الاشتراك، وهتلاقي حالة الطلب في نفس الصفحة.',
      confirmLabel: 'ابعت طلب الدفع',
      fields: [
        { name: 'reference', label: 'رقم العملية في InstaPay', required: true, autoComplete: 'off' },
        { name: 'payer_phone', label: 'رقم الموبايل اللي حوّلت منه (اختياري)', type: 'tel', placeholder: '01xxxxxxxxx' },
        { name: 'receipt_reference', label: 'لينك صورة الإيصال (اختياري)', hint: 'لو بعتّ الإيصال على واتساب الدعم، اكتب هنا إنك بعته.' },
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' },
      ],
      validate: (v) => (v.reference.length < 3 ? 'رقم العملية لازم يكون 3 حروف أو أكتر' : null),
      submit: async (v) => {
        await apiRequest('/billing/manual-requests', {
          method: 'POST',
          body: {
            plan_price_id: price.id,
            reference: v.reference,
            ...(v.payer_phone && { payer_phone: v.payer_phone }),
            ...(v.receipt_reference && { receipt_reference: v.receipt_reference }),
            ...(v.note && { note: v.note }),
          },
        });
        toast('وصل طلب الدفع. هنراجعه ونفعّل الاشتراك أول ما يتأكد.', 'good');
        await refresh();
      },
    });
  }

  /** Card payments leave the dashboard for the provider's hosted page; the webhook activates on return. */
  async function pay(plan: Plan, price: PlanPrice) {
    if (!selected) return;
    if (selected === 'instapay') return payInstapay(plan, price);

    const key = `${price.id}:${selected}`;
    setStarting(key);
    try {
      const result = await apiRequest<{ url: string }>('/billing/checkout', {
        method: 'POST',
        body: { plan_price_id: price.id, provider: selected },
      });
      window.location.assign(result.url);
    } catch (e) {
      setStarting(null);
      toast(e instanceof ApiError ? e.message : 'تعذر بدء الدفع، جرّب تاني', 'bad');
    }
  }

  // Stripe/Paymob callbacks arrive after the browser returns. Poll briefly so the state card catches up
  // without the customer having to know what a webhook is.
  useEffect(() => {
    if (checkout !== 'success') return;
    let alive = true;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      try {
        const next = await apiRequest<SubscriptionStatus>('/subscriptions/status');
        if (!alive) return;
        setStatus(next);
        if (next.state === 'active' || next.state === 'trial') {
          clearInterval(timer);
          router.refresh();
        }
      } catch {
        /* keep the last known state; the manual refresh button is still there */
      }
      if (tries >= 8) clearInterval(timer);
    }, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [checkout, router]);

  async function cancelRenewal() {
    if (!status.subscription_id) return;
    const ok = await confirmDialog('إلغاء تجديد الاشتراك', {
      sub: `الاشتراك هيفضل شغال لحد ${formatDate(status.current_period_end)}، وبعدها الفريق هيقف. بياناتكم بتفضل محفوظة، وتقدر تشترك تاني في أي وقت.`,
      confirmLabel: 'ألغِ التجديد',
    });
    if (!ok) return;
    try {
      await apiRequest(`/subscriptions/${status.subscription_id}/cancel`, { method: 'POST', body: { at_period_end: true } });
      toast('اتلغى التجديد. الاشتراك شغال لحد آخر الفترة.', 'good');
      await refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حصلت مشكلة، جرّب تاني', 'bad');
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('اتنسخ', 'good');
    } catch {
      toast('مقدرناش ننسخ، انسخه بإيدك', 'bad');
    }
  }

  const period = periodLine(status);
  const whatsapp = methods.support_whatsapp?.replace(/[^\d]/g, '');

  return (
    <div className="billing">
      {loadErrors.length > 0 && <p className="hint">جزء من البيانات ماتحمّلش: {loadErrors[0]}</p>}

      {checkout === 'success' && (
        <p className="billing-notice good" role="status">
          وصلنا الدفع{provider ? ` من ${PROVIDER_LABEL[provider] ?? provider}` : ''} وبنأكد الاشتراك خلال لحظات.{' '}
          <button type="button" onClick={refresh}>
            حدّث الحالة
          </button>
        </p>
      )}
      {checkout === 'cancelled' && (
        <p className="billing-notice" role="status">
          اتلغى الدفع. تقدر تختار طريقة تانية وتجرّب تاني.
        </p>
      )}

      <section>
        <h3>اشتراكك</h3>
        <div className={`card billing-status edge-${info.tone}`}>
          <div className="billing-status-head">
            <div>
              <div className="billing-plan-name">{status.plan?.name ?? 'مفيش باقة'}</div>
              {status.plan && (
                <div className="billing-muted">
                  {formatMoney(status.plan.amount, status.plan.currency)} / {INTERVAL[status.plan.interval]?.per ?? status.plan.interval}
                </div>
              )}
            </div>
            <Badge tone={info.tone}>{info.label}</Badge>
          </div>
          <p className="billing-state-text">{info.text}</p>
          {period && <p className="billing-period">{period}</p>}
          {pending.length > 0 && (
            <p className="billing-period">
              عندك {pending.length === 1 ? 'طلب دفع' : `${pending.length} طلبات دفع`} بيتراجع (رقم العملية <bdi>{pending[0].reference}</bdi>).
            </p>
          )}
          <div className="billing-actions">
            {needsPayment && plans.length > 0 && (
              <button type="button" className="primary" onClick={() => document.getElementById('plans')?.scrollIntoView({ behavior: 'smooth' })}>
                اختار باقة وادفع ↓
              </button>
            )}
            {canManage && (status.state === 'active' || status.state === 'trial') && !status.cancel_at_period_end && status.subscription_id && (
              <button type="button" className="danger" onClick={cancelRenewal}>
                إلغاء التجديد
              </button>
            )}
          </div>
        </div>
      </section>

      <section id="plans">
        <h3>الباقات</h3>
        <div className="card billing-method">
          <div className="billing-method-main">
            <div className="billing-muted">طريقة الدفع</div>
            {available.length === 0 ? (
              <p className="billing-muted">طريقة الدفع لسه بتتجهّز. كلّم الدعم عشان تدفع{whatsapp ? '' : '.'}</p>
            ) : (
              <div className="pay-methods" role="radiogroup" aria-label="طريقة الدفع">
                {available.map((option) => (
                  <label key={option.id} className={`pay-method${selected === option.id ? ' selected' : ''}`}>
                    <input
                      type="radio"
                      name="pay-method"
                      value={option.id}
                      checked={selected === option.id}
                      onChange={() => setMethod(option.id)}
                    />
                    <span>
                      <strong>{option.label}</strong>
                      <small>{option.hint}</small>
                    </span>
                  </label>
                ))}
              </div>
            )}
            {selected === 'instapay' && methods.instapay && (
              <div className="pay-instapay">
                <div className="billing-muted">حوّل على InstaPay إلى</div>
                {methods.instapay.address && (
                  <div className="billing-address" dir="ltr">
                    {methods.instapay.address}
                  </div>
                )}
                {methods.instapay.account_name && <div className="billing-muted">باسم {methods.instapay.account_name}</div>}
                {methods.instapay.url && (
                  <a className="pay-open" href={methods.instapay.url} target="_blank" rel="noopener noreferrer">
                    افتح InstaPay وحوّل
                  </a>
                )}
              </div>
            )}
            {selected === 'stripe' && (
              <p className="billing-muted">هيتم تحويلك لصفحة Stripe الآمنة، والاشتراك هيتجدد تلقائيًا. تقدر تلغي التجديد من نفس الصفحة.</p>
            )}
            {selected === 'paymob' && (
              <p className="billing-muted">هيتم تحويلك لصفحة Paymob الآمنة. الدفعة بتغطي فترة واحدة، وبعدها تقدر تجدّد.</p>
            )}
          </div>
          <div className="billing-method-actions">
            {selected === 'instapay' && methods.instapay?.address && (
              <button type="button" onClick={() => copy(methods.instapay!.address as string)}>
                انسخ العنوان
              </button>
            )}
            {whatsapp && (
              <a className="billing-support" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">
                كلّم الدعم على واتساب
              </a>
            )}
          </div>
        </div>

        {plans.length === 0 ? (
          <div className="empty">
            <strong>مفيش باقات متاحة دلوقتي</strong>كلّم الدعم عشان نجهّزلك اشتراك.
          </div>
        ) : (
          <div className="plan-grid">
            {plans.map((plan) => {
              const prices = payablePrices(plan);
              const current = prices.some((p) => p.id === status.plan?.plan_price_id);
              return (
                <div key={plan.id} className={`card plan-card${current ? ' current' : ''}`}>
                  <div className="plan-card-head">
                    <strong>{plan.name}</strong>
                    {current && <Badge tone="brand">باقتك الحالية</Badge>}
                  </div>
                  {plan.description && <p className="billing-muted">{plan.description}</p>}
                  {featureLines(plan.features).length > 0 && (
                    <ul className="plan-features">
                      {featureLines(plan.features).map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                  )}
                  <div className="plan-prices">
                    {prices.map((price) => (
                      <div key={price.id} className="plan-price">
                        <div>
                          <span className="plan-amount">{formatMoney(price.amount, price.currency)}</span>
                          <span className="billing-muted"> / {INTERVAL[price.interval]?.per ?? price.interval}</span>
                        </div>
                        {canPay && (
                          <button
                            type="button"
                            className={current ? undefined : 'primary'}
                            disabled={starting !== null}
                            onClick={() => pay(plan, price)}
                          >
                            {starting === `${price.id}:${selected}` ? 'جاري التحويل…' : current ? 'جدّد' : 'اشترك'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {!canManage && <p className="hint">الدفع وإلغاء التجديد لصاحب الشركة بس.</p>}
      </section>

      <section>
        <h3>طلبات الدفع</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>الباقة</th>
                <th>المبلغ</th>
                <th>رقم العملية</th>
                <th>الحالة</th>
                <th>ملاحظة المراجعة</th>
              </tr>
            </thead>
            <tbody>
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-row">
                    مفيش طلبات دفع لسه
                  </td>
                </tr>
              ) : (
                requests.map((r) => {
                  const s = REQUEST_STATUS[r.status];
                  return (
                    <tr key={r.id}>
                      <td>{formatDate(r.created_at)}</td>
                      <td>{priceById.get(r.plan_price_id)?.plan.name ?? '—'}</td>
                      <td>{formatMoney(r.expected_amount, r.currency)}</td>
                      <td dir="ltr">{r.reference}</td>
                      <td>{s ? <Badge tone={s.tone}>{s.label}</Badge> : r.status}</td>
                      <td>{r.review_note || '—'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3>المدفوعات</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>المبلغ</th>
                <th>طريقة الدفع</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-row">
                    مفيش مدفوعات متسجلة لسه
                  </td>
                </tr>
              ) : (
                payments.map((p) => {
                  const s = PAYMENT_STATUS[p.status];
                  return (
                    <tr key={p.id}>
                      <td>{formatDate(p.paid_at ?? p.created_at)}</td>
                      <td>{formatMoney(p.amount, p.currency)}</td>
                      <td>{PROVIDER_LABEL[p.provider] ?? p.provider}</td>
                      <td>{s ? <Badge tone={s.tone}>{s.label}</Badge> : p.status}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
      {dialog}
      {toasts}
    </div>
  );
}

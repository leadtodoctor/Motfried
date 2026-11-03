'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  featureLines,
  formatDate,
  formatMoney,
  INTERVAL,
  NEEDS_PAYMENT,
  PAYMENT_STATUS,
  payablePrices,
  periodLine,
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
}: {
  status: SubscriptionStatus;
  plans: Plan[];
  requests: ManualPaymentRequest[];
  payments: Payment[];
  methods: PaymentMethods;
  /** billing.manage: pay and cancel. billing.view alone only reads. */
  canManage: boolean;
  loadErrors: string[];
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
  const canPay = canManage && !!methods.instapay && status.state !== 'suspended';

  async function refresh() {
    const [s, r] = await Promise.all([
      apiRequest<SubscriptionStatus>('/subscriptions/status'),
      apiRequest<ManualPaymentRequest[]>('/billing/manual-requests'),
    ]);
    setStatus(s);
    setRequests(r);
    router.refresh(); // the banner and the menu follow the new state
  }

  async function pay(plan: Plan, price: PlanPrice) {
    const ip = methods.instapay!;
    const amount = formatMoney(price.amount, price.currency);
    await openDialog({
      title: `ادفع ${plan.name}`,
      sub:
        `حوّل ${amount} (${INTERVAL[price.interval].every}) على InstaPay إلى:\n${ip.address}${ip.account_name ? ` — ${ip.account_name}` : ''}\n\n` +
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
          {methods.instapay ? (
            <>
              <div>
                <div className="billing-muted">الدفع عن طريق InstaPay على</div>
                <div className="billing-address" dir="ltr">
                  {methods.instapay.address}
                </div>
                {methods.instapay.account_name && <div className="billing-muted">باسم {methods.instapay.account_name}</div>}
              </div>
              <button type="button" onClick={() => copy(methods.instapay!.address)}>
                انسخ العنوان
              </button>
            </>
          ) : (
            <div className="billing-muted">طريقة الدفع لسه بتتجهّز. كلّم الدعم عشان تدفع{whatsapp ? '' : '.'}</div>
          )}
          {whatsapp && (
            <a className="billing-support" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">
              كلّم الدعم على واتساب
            </a>
          )}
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
                          <button type="button" className={current ? undefined : 'primary'} onClick={() => pay(plan, price)}>
                            {current ? 'جدّد' : 'اشترك'}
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
                      <td>{p.provider === 'instapay' ? 'InstaPay' : p.provider}</td>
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

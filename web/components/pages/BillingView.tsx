'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  formatDate,
  formatMoney,
  INTERVAL,
  NEEDS_PAYMENT,
  PAYMENT_STATUS,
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
import { MeetingBooking } from './MeetingBooking';
import { PricingPlans } from './PricingPlans';
import { useToasts } from '../ui/useToasts';

const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={`badge tone-${tone}`}>{children}</span>;
const Icon = ({ name }: { name: string }) => <span className="material-symbols-outlined" aria-hidden="true">{name}</span>;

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
  /** ?checkout=success|cancelled (or failed: a declined Paymob payment), from the provider's return URL. Display only. */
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
    methods.instapay ? { id: 'instapay' as const, label: 'InstaPay', hint: 'تحويل، ثم تفعيل بعد مراجعة رقم العملية' } : null,
    methods.paymob?.enabled ? { id: 'paymob' as const, label: 'بطاقة أو محفظة (Paymob)', hint: 'دفع فوري، دفعة واحدة لكل فترة' } : null,
    methods.stripe?.enabled ? { id: 'stripe' as const, label: 'بطاقة (Stripe)', hint: 'دفع فوري مع تجديد تلقائي' } : null,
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
    const target = ip.address ? `${ip.address}${ip.account_name ? ` — ${ip.account_name}` : ''}` : ip.account_name ?? 'حساب InstaPay الخاص بنا';
    await openDialog({
      title: `ادفع ${plan.name}`,
      sub:
        `حوّل ${amount} (${INTERVAL[price.interval].every}) على InstaPay إلى:\n${target}\n\n` +
        'بعد التحويل أدخل رقم العملية. سنراجعه ونفعّل الاشتراك، وتظهر حالة الطلب هنا.',
      confirmLabel: 'أرسل طلب الدفع',
      fields: [
        { name: 'reference', label: 'رقم العملية في InstaPay', required: true, autoComplete: 'off' },
        { name: 'payer_phone', label: 'رقم الجوال الذي حوّلت منه (اختياري)', type: 'tel', placeholder: '01xxxxxxxxx' },
        { name: 'receipt_reference', label: 'رابط صورة الإيصال (اختياري)', hint: 'إن أرسلت الإيصال عبر واتساب الدعم فاذكر ذلك هنا.' },
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' },
      ],
      validate: (v) => (v.reference.length < 3 ? 'رقم العملية يجب أن يتكون من 3 أحرف على الأقل' : null),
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
        toast('استلمنا طلب الدفع، وسنفعّل الاشتراك بعد مراجعته.', 'good');
        await refresh();
      },
    });
  }

  /** Card payments leave the dashboard for the provider's hosted page; the webhook activates on return. */
  async function pay(plan: Plan, price: PlanPrice) {
    if (!selected) return;
    if (selected === 'instapay') return payInstapay(plan, price);

    setStarting(price.id);
    try {
      const result = await apiRequest<{ url: string }>('/billing/checkout', {
        method: 'POST',
        body: { plan_price_id: price.id, provider: selected },
      });
      window.location.assign(result.url);
    } catch (e) {
      setStarting(null);
      toast(e instanceof ApiError ? e.message : 'تعذر بدء الدفع، حاول مرة أخرى', 'bad');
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
      sub: `يبقى الاشتراك فعّالًا حتى ${formatDate(status.current_period_end)}، ثم يتوقف الفريق عن العمل. تبقى بياناتكم محفوظة، ويمكنك الاشتراك مجددًا في أي وقت.`,
      confirmLabel: 'ألغِ التجديد',
    });
    if (!ok) return;
    try {
      await apiRequest(`/subscriptions/${status.subscription_id}/cancel`, { method: 'POST', body: { at_period_end: true } });
      toast('أُلغي التجديد. يبقى الاشتراك فعّالًا حتى نهاية الفترة.', 'good');
      await refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('تم النسخ', 'good');
    } catch {
      toast('تعذّر النسخ، انسخه يدويًا', 'bad');
    }
  }

  const period = periodLine(status);
  const whatsapp = methods.support_whatsapp?.replace(/[^\d]/g, '');
  const [tab, setTab] = useState<'requests' | 'payments'>(pending.length || payments.length === 0 ? 'requests' : 'payments');
  const renews = status.state === 'active' || status.state === 'trial';
  const ICON: Record<PayMethod, string> = { instapay: 'account_balance', paymob: 'credit_card', stripe: 'credit_card' };

  return (
    <div className="ac billing">
      <header className="ac-head">
        <h2>الاشتراك والدفع</h2>
        <p>
          اشتراك المنصة يفتح النظام لفريقك كله. رصيد «المساعد الذكي» منفصل عنه ويُشحن من صفحة{' '}
          <Link href="/assistant-credits">رصيد المساعد الذكي</Link>.
        </p>
      </header>

      {loadErrors.length > 0 && <p className="hint">جزء من البيانات لم يُحمَّل: {loadErrors[0]}</p>}
      {checkout === 'success' && (
        <p className="billing-notice good" role="status">
          وصلنا الدفع{provider ? ` من ${PROVIDER_LABEL[provider] ?? provider}` : ''} ونؤكد الاشتراك خلال لحظات.{' '}
          <button type="button" onClick={refresh}>حدّث الحالة</button>
        </p>
      )}
      {checkout === 'cancelled' && <p className="billing-notice" role="status">أُلغي الدفع. يمكنك اختيار طريقة أخرى والمحاولة مرة أخرى.</p>}
      {checkout === 'failed' && (
        <p className="billing-notice" role="alert">
          لم تتم عملية الدفع{provider ? ` عبر ${PROVIDER_LABEL[provider] ?? provider}` : ''} ولم يُخصم أي مبلغ. تحقق من بيانات البطاقة أو المحفظة وحاول مرة أخرى، أو اختر طريقة دفع أخرى.
        </p>
      )}

      <section className={`ac-hero tone-${info.tone}`}>
        <div className="ac-hero-main">
          <span className="ac-hero-icon"><Icon name="workspace_premium" /></span>
          <div className="ac-hero-text">
            <div className="ac-hero-label">باقتك الحالية</div>
            <div className="ac-hero-n bl-plan">{status.plan?.name ?? 'لا يوجد باقة'}</div>
            {status.plan && <div className="ac-hero-label">{formatMoney(status.plan.amount, status.plan.currency)} / {INTERVAL[status.plan.interval]?.per ?? status.plan.interval}</div>}
          </div>
          <Badge tone={info.tone}>{info.label}</Badge>
        </div>
        <dl className="ac-stats">
          <div><dt>{status.cancel_at_period_end ? 'ينتهي في' : 'الفترة الحالية حتى'}</dt><dd className="bl-stat-text">{status.current_period_end ? formatDate(status.current_period_end) : '—'}</dd></div>
          <div><dt>التجديد</dt><dd className="bl-stat-text">{!renews ? '—' : status.cancel_at_period_end ? 'أُلغي التجديد' : 'يتجدد'}</dd></div>
          <div><dt>طلبات دفع قيد المراجعة</dt><dd>{pending.length}</dd></div>
        </dl>
        <p className="ac-hero-note"><Icon name="info" /><span>{info.text}{period ? ` ${period}` : ''}{pending.length > 0 && <> · رقم العملية قيد المراجعة <bdi>{pending[0].reference}</bdi></>}</span></p>
        {(needsPayment && plans.length > 0) || (canManage && renews && !status.cancel_at_period_end && status.subscription_id) ? (
          <div className="billing-actions">
            {needsPayment && plans.length > 0 && (
              <button type="button" className="primary" onClick={() => document.getElementById('plans')?.scrollIntoView({ behavior: 'smooth' })}>اختر باقة وادفع</button>
            )}
            {canManage && renews && !status.cancel_at_period_end && status.subscription_id && (
              <button type="button" className="bl-cancel" onClick={cancelRenewal}>إلغاء التجديد</button>
            )}
          </div>
        ) : null}
      </section>

      <div className="ac-steps" id="plans">
        <section className="ac-step">
          <h3><span className="ac-step-n">1</span>طريقة الدفع</h3>
          {available.length === 0 ? (
            <p className="hint">لا توجد طريقة دفع جاهزة الآن. تواصل مع الدعم لإتمام الدفع.</p>
          ) : (
            <div className="ac-methods" role="radiogroup" aria-label="طريقة الدفع">
              {available.map((m) => (
                <button type="button" role="radio" key={m.id} aria-checked={selected === m.id} className={`ac-method${selected === m.id ? ' on' : ''}`} onClick={() => setMethod(m.id)}>
                  <span className="ac-method-icon"><Icon name={ICON[m.id]} /></span>
                  <span className="ac-method-text"><b>{m.label}</b><small>{m.hint}</small></span>
                </button>
              ))}
            </div>
          )}
          {selected === 'instapay' && methods.instapay && (
            <div className="ac-pay-to">
              <div className="ac-pay-info">
                <small>حوّل قيمة الباقة على InstaPay إلى</small>
                {methods.instapay.address && <strong dir="ltr">{methods.instapay.address}</strong>}
                {methods.instapay.account_name && <small>باسم {methods.instapay.account_name}</small>}
              </div>
              <div className="ac-pay-actions">
                {methods.instapay.address && <button type="button" onClick={() => copy(methods.instapay!.address as string)}><Icon name="content_copy" />نسخ</button>}
                {methods.instapay.url && <a href={methods.instapay.url} target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" />افتح InstaPay</a>}
              </div>
            </div>
          )}
          {selected === 'instapay' && <p className="hint bl-steps-hint">بعد التحويل اضغط «اشترك» على الباقة واكتب رقم العملية، ونفعّل الاشتراك بعد مراجعته.</p>}
          {selected === 'stripe' && <p className="hint bl-steps-hint">ستنتقل إلى صفحة Stripe الآمنة، ويتجدد الاشتراك تلقائيًا ويمكنك إلغاء التجديد من هنا.</p>}
          {selected === 'paymob' && <p className="hint bl-steps-hint">ستنتقل إلى صفحة Paymob الآمنة. تغطي الدفعة فترة واحدة، وبعدها تجدد من هنا.</p>}
          {whatsapp && (
            <a className="bl-support" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer"><Icon name="support_agent" />محتاج مساعدة في الدفع؟ تواصل مع الدعم عبر واتساب</a>
          )}
        </section>

        <section className="ac-step">
          <h3><span className="ac-step-n">2</span>اختر الباقة</h3>
          {plans.length === 0 ? (
            <MeetingBooking canManage={canManage} toast={toast} />
          ) : (
            <PricingPlans plans={plans} currentPriceId={status.plan?.plan_price_id} canPay={canPay} busyKey={starting} onPay={pay} />
          )}
          {!canManage && <p className="hint">الدفع وإلغاء التجديد لمن لديه صلاحية إدارة الاشتراك والدفع.</p>}
        </section>
      </div>

      <section className="ac-log">
        <div className="section-tabs" role="tablist" aria-label="السجل">
          <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>طلبات الدفع{pending.length ? ` (${pending.length})` : ''}</button>
          <button type="button" role="tab" aria-selected={tab === 'payments'} onClick={() => setTab('payments')}>المدفوعات</button>
        </div>
        <div className="table-wrap">
          {tab === 'requests' ? (
            <table>
              <thead><tr><th>التاريخ</th><th>الباقة</th><th>المبلغ</th><th>رقم العملية</th><th>الحالة</th><th>ملاحظة المراجعة</th></tr></thead>
              <tbody>
                {requests.length === 0 ? (
                  <tr><td colSpan={6} className="empty-row">لا يوجد طلبات دفع بعد</td></tr>
                ) : (
                  requests.map((r) => {
                    const st = REQUEST_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <td>{formatDate(r.created_at)}</td>
                        <td>{priceById.get(r.plan_price_id)?.plan.name ?? '—'}</td>
                        <td>{formatMoney(r.expected_amount, r.currency)}</td>
                        <td dir="ltr">{r.reference}</td>
                        <td>{st ? <Badge tone={st.tone}>{st.label}</Badge> : r.status}</td>
                        <td>{r.review_note || '—'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table>
              <thead><tr><th>التاريخ</th><th>المبلغ</th><th>طريقة الدفع</th><th>الحالة</th></tr></thead>
              <tbody>
                {payments.length === 0 ? (
                  <tr><td colSpan={4} className="empty-row">لا يوجد مدفوعات مسجّلة بعد</td></tr>
                ) : (
                  payments.map((p) => {
                    const st = PAYMENT_STATUS[p.status];
                    return (
                      <tr key={p.id}>
                        <td>{formatDate(p.paid_at ?? p.created_at)}</td>
                        <td>{formatMoney(p.amount, p.currency)}</td>
                        <td>{PROVIDER_LABEL[p.provider] ?? p.provider}</td>
                        <td>{st ? <Badge tone={st.tone}>{st.label}</Badge> : p.status}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
      {dialog}
      {toasts}
    </div>
  );
}

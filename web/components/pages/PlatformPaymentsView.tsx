'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDate, formatMoney, PAYMENT_STATUS, REQUEST_STATUS, type Payment } from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import type { PlatformPaymentRequest } from '../../lib/platform';
import { latinDigits } from '../../lib/validate';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

type Tab = 'pending' | 'requests' | 'payments';

const PAYMENT_METHODS = [
  { value: 'instapay', label: 'InstaPay' },
  { value: 'cash', label: 'نقدًا' },
  { value: 'bank_transfer', label: 'تحويل بنكي' },
  { value: 'wallet', label: 'محفظة إلكترونية' },
  { value: 'other', label: 'طريقة أخرى' },
];
const methodLabel = (p: string) => PAYMENT_METHODS.find((m) => m.value === p)?.label ?? p;

export interface PriceOption {
  value: string;
  label: string;
  amount: string | number;
  currency: string;
  /** A plan made for one company: offered for that company only. */
  companyId: string | null;
}

/** The amount the admin typed (Arabic digits allowed), or null when it is not a usable number. */
function amountOf(raw: string): number | null {
  const n = Number(latinDigits(raw).trim());
  return raw.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * Manual payments (InstaPay) waiting for a person: approving one activates or extends the company's subscription
 * and records the payment, so the page asks to check the money arrived first; a rejection needs a reason the
 * company will read on its billing page. A payment received outside the app (InstaPay, cash…) is recorded by hand
 * with the amount actually paid.
 */
export function PlatformPaymentsView({
  initialRequests,
  payments,
  companyNames,
  priceNames,
  paymentCompany,
  priceOptions,
}: {
  initialRequests: PlatformPaymentRequest[];
  payments: Payment[];
  companyNames: Record<string, string>;
  priceNames: Record<string, string>;
  /** The company of each payment, by payment id (through its subscription). */
  paymentCompany: Record<string, string>;
  /** Active plan prices, for a payment recorded by hand. */
  priceOptions: PriceOption[];
}) {
  const router = useRouter();
  const [requests, setRequests] = useState(initialRequests);
  const pending = requests.filter((r) => r.status === 'pending_verification');
  const [tab, setTab] = useState<Tab>(pending.length ? 'pending' : 'requests');
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  const company = (id: string) => companyNames[id] ?? '—';
  const reload = async () => setRequests(await apiRequest<PlatformPaymentRequest[]>('/billing/manual-requests'));

  async function approve(r: PlatformPaymentRequest) {
    await openDialog({
      title: `قبول دفع ${company(r.company_id)}`,
      sub:
        `تأكد من أن ${formatMoney(r.expected_amount, r.currency)} وصلت فعلًا على InstaPay برقم العملية ${r.reference}.\n` +
        `بعد القبول سيُفعَّل اشتراك الشركة أو يُمدَّد على ${priceNames[r.plan_price_id] ?? 'الباقة'}، وسيُسجَّل الدفع.`,
      confirmLabel: 'اقبل وفعّل الاشتراك',
      fields: [
        { name: 'amount', label: `المبلغ المستلم (${r.currency})`, kind: 'number', value: String(Number(r.expected_amount)), autoComplete: 'off' },
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' },
      ],
      validate: (v) => (amountOf(v.amount) == null ? 'أدخل المبلغ المستلم رقمًا' : null),
      submit: async (v) => {
        const amount = amountOf(v.amount);
        await apiRequest(`/billing/manual-requests/${r.id}/approve`, {
          method: 'POST',
          body: { ...(amount != null && amount !== Number(r.expected_amount) && { amount }), ...(v.note && { note: v.note }) },
        });
        toast(`قُبل الدفع وفُعِّل اشتراك ${company(r.company_id)}`, 'good');
        await reload();
      },
    });
  }

  async function reject(r: PlatformPaymentRequest) {
    await openDialog({
      title: `رفض دفع ${company(r.company_id)}`,
      sub: 'السبب سيظهر للشركة في صفحة الاشتراك، فاكتبه بوضوح.',
      confirmLabel: 'ارفض',
      danger: true,
      fields: [{ name: 'note', label: 'السبب', type: 'textarea', required: true, placeholder: 'مثلًا: رقم العملية غير موجود في التحويلات، أرسل صورة الإيصال على واتساب' }],
      validate: (v) => (v.note.length > 500 ? 'السبب يجب ألا يزيد على 500 حرف' : null),
      submit: async (v) => {
        await apiRequest(`/billing/manual-requests/${r.id}/reject`, { method: 'POST', body: { note: v.note } });
        toast('رُفض الطلب، وسترى الشركة السبب', 'good');
        await reload();
      },
    });
  }

  async function record() {
    const companies = Object.entries(companyNames)
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
    await openDialog({
      title: 'تسجيل دفعة يدويًا',
      sub: 'لدفعة وصلتك خارج التطبيق (InstaPay أو نقدًا أو غير ذلك). تُسجَّل بالمبلغ الذي تكتبه، ويُفعَّل اشتراك الشركة أو يُمدَّد مدة واحدة من الباقة المختارة.',
      confirmLabel: 'سجّل الدفعة',
      fields: [
        { name: 'company_id', label: 'الشركة', type: 'select', options: companies, value: companies[0]?.value },
        { name: 'plan_price_id', label: 'الباقة', type: 'select', options: priceOptions, value: priceOptions[0]?.value },
        { name: 'amount', label: 'المبلغ المدفوع (اختياري)', kind: 'number', placeholder: 'اتركه فارغًا ليُسجَّل سعر الباقة', autoComplete: 'off' },
        { name: 'method', label: 'طريقة الدفع', type: 'select', options: PAYMENT_METHODS, value: 'instapay' },
        { name: 'reference', label: 'رقم العملية (اختياري)', placeholder: 'رقم تحويل InstaPay أو رقم الإيصال', maxLength: 100, autoComplete: 'off' },
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea', placeholder: 'للسجل' },
      ],
      validate: (v) => {
        if (!v.company_id) return 'اختر الشركة';
        const price = priceOptions.find((p) => p.value === v.plan_price_id);
        if (!price) return 'اختر الباقة';
        if (price.companyId && price.companyId !== v.company_id) return 'هذه الباقة مخصصة لشركة أخرى';
        if (v.amount && amountOf(v.amount) == null) return 'أدخل المبلغ رقمًا';
        return null;
      },
      submit: async (v) => {
        const price = priceOptions.find((p) => p.value === v.plan_price_id)!;
        try {
          await apiRequest('/billing/manual-requests/record', {
            method: 'POST',
            body: {
              company_id: v.company_id,
              plan_price_id: v.plan_price_id,
              amount: amountOf(v.amount) ?? Number(price.amount),
              method: v.method,
              ...(v.reference && { reference: v.reference }),
              ...(v.note && { note: v.note }),
            },
          });
        } catch (e) {
          throw new Error(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
        }
        toast(`سُجِّلت الدفعة وفُعِّل اشتراك ${company(v.company_id)}`, 'good');
        setTab('payments');
        router.refresh();
      },
    });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('تم النسخ', 'good');
    } catch {
      toast('تعذّر النسخ، انسخه يدويًا', 'bad');
    }
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'pending', label: `مستنية مراجعة (${pending.length})` },
    { key: 'requests', label: 'كل الطلبات' },
    { key: 'payments', label: 'المدفوعات' },
  ];

  return (
    <section>
      <div className="section-head">
        <h3>مراجعة المدفوعات</h3>
        <button type="button" className="primary" onClick={record}>
          تسجيل دفعة يدويًا
        </button>
      </div>
      <div className="section-tabs" role="tablist" aria-label="المدفوعات">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'pending' &&
        (pending.length === 0 ? (
          <div className="empty">
            <strong>لا يوجد طلبات مستنية</strong>كل طلبات الدفع رُوجعت.
          </div>
        ) : (
          <div className="review-grid">
            {pending.map((r) => (
              <div key={r.id} className="card review-card">
                <div className="review-head">
                  <Link href={`/platform/companies/${r.company_id}`} className="company-link">
                    {company(r.company_id)}
                  </Link>
                  <span className="review-amount">{formatMoney(r.expected_amount, r.currency)}</span>
                </div>
                <div className="cell-sub">{priceNames[r.plan_price_id] ?? '—'}</div>
                <dl className="review-facts">
                  <dt>رقم العملية</dt>
                  <dd>
                    <bdi>{r.reference}</bdi>{' '}
                    <button type="button" className="link-btn" onClick={() => copy(r.reference)}>
                      انسخ
                    </button>
                  </dd>
                  {r.payer_phone && (
                    <>
                      <dt>حوّل من</dt>
                      <dd dir="ltr">{r.payer_phone}</dd>
                    </>
                  )}
                  {r.receipt_reference && (
                    <>
                      <dt>الإيصال</dt>
                      <dd>{r.receipt_reference}</dd>
                    </>
                  )}
                  {r.note && (
                    <>
                      <dt>ملاحظة</dt>
                      <dd>{r.note}</dd>
                    </>
                  )}
                  <dt>أُرسل</dt>
                  <dd>{formatDate(r.created_at)}</dd>
                </dl>
                <div className="review-actions">
                  <button type="button" className="primary" onClick={() => approve(r)}>
                    اقبل
                  </button>
                  <button type="button" className="danger" onClick={() => reject(r)}>
                    ارفض
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}

      {tab === 'requests' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>أُرسل</th>
                <th>الشركة</th>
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
                    لا يوجد طلبات دفع بعد
                  </td>
                </tr>
              ) : (
                [...requests]
                  .sort((a, b) => b.created_at.localeCompare(a.created_at))
                  .map((r) => {
                    const s = REQUEST_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <td>{formatDate(r.created_at)}</td>
                        <td>
                          <Link href={`/platform/companies/${r.company_id}`}>{company(r.company_id)}</Link>
                        </td>
                        <td>{formatMoney(r.expected_amount, r.currency)}</td>
                        <td dir="ltr">{r.reference}</td>
                        <td>{s ? <span className={`badge tone-${s.tone}`}>{s.label}</span> : r.status}</td>
                        <td>{r.review_note || '—'}</td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'payments' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>الشركة</th>
                <th>المبلغ</th>
                <th>طريقة الدفع</th>
                <th>رقم العملية</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-row">
                    لا يوجد مدفوعات مسجّلة بعد
                  </td>
                </tr>
              ) : (
                payments.map((p) => {
                  const s = PAYMENT_STATUS[p.status];
                  const cid = paymentCompany[p.id];
                  return (
                    <tr key={p.id}>
                      <td>{formatDate(p.paid_at ?? p.created_at)}</td>
                      <td>{cid ? <Link href={`/platform/companies/${cid}`}>{company(cid)}</Link> : '—'}</td>
                      <td>{formatMoney(p.amount, p.currency)}</td>
                      <td>{methodLabel(p.provider)}</td>
                      <td dir="ltr">{p.provider_payment_id || '—'}</td>
                      <td>{s ? <span className={`badge tone-${s.tone}`}>{s.label}</span> : p.status}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

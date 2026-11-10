'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatDate, formatMoney, PAYMENT_STATUS, REQUEST_STATUS, type Payment } from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import type { PlatformPaymentRequest } from '../../lib/platform';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

type Tab = 'pending' | 'requests' | 'payments';

/**
 * Manual payments (InstaPay) waiting for a person: approving one activates or extends the company's subscription
 * and records the payment, so the page asks to check the money arrived first; a rejection needs a reason the
 * company will read on its billing page.
 */
export function PlatformPaymentsView({
  initialRequests,
  payments,
  companyNames,
  priceNames,
  paymentCompany,
}: {
  initialRequests: PlatformPaymentRequest[];
  payments: Payment[];
  companyNames: Record<string, string>;
  priceNames: Record<string, string>;
  /** The company of each payment, by payment id (through its subscription). */
  paymentCompany: Record<string, string>;
}) {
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
      fields: [{ name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' }],
      submit: async (v) => {
        await apiRequest(`/billing/manual-requests/${r.id}/approve`, { method: 'POST', body: v.note ? { note: v.note } : {} });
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
      <h3>مراجعة المدفوعات</h3>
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
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-row">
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
                      <td>{p.provider === 'instapay' ? 'InstaPay' : p.provider}</td>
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

'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CREDIT_REQUEST_STATUS, requestsWord, type CompanyCredit, type CreditPack, type CreditRequest } from '../../lib/assistant-credits';
import { formatDate, formatMoney } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

interface Overview { packs: CreditPack[]; requests: (CreditRequest & { companyName: string })[]; companies: CompanyCredit[] }
type Tab = 'pending' | 'companies' | 'packs' | 'requests';

const intOf = (v: string) => (/^-?\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

/**
 * «رصيد المساعد الذكي» for the platform admin: the charge requests to check against InstaPay (approving adds the
 * pack's requests to the company, once), every company's balance with a hand grant, and the packs on sale.
 */
export function PlatformAssistantCreditsView({ initial }: { initial: Overview }) {
  const [data, setData] = useState(initial);
  const pending = data.requests.filter((r) => r.status === 'pending');
  const [tab, setTab] = useState<Tab>(pending.length ? 'pending' : 'companies');
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  const reload = async () => setData(await apiRequest<Overview>('/platform-admin/assistant-credits'));

  async function approve(r: CreditRequest & { companyName: string }) {
    await openDialog({
      title: `قبول شحن ${r.companyName}`,
      sub: `تأكد أن ${formatMoney(r.amount, r.currency)} وصلت فعلًا على InstaPay${r.reference ? ` برقم العملية ${r.reference}` : ' (راجع صورة الإيصال)'}.\nالشركة طلبت ${requestsWord(r.requests)}، ويمكنك تغيير العدد الذي يُضاف.`,
      confirmLabel: 'اقبل واشحن الرصيد',
      fields: [
        { name: 'requests', label: 'عدد الطلبات التي تُضاف', required: true, value: String(r.requests), check: (v) => (intOf(v) > 0 ? null : 'اكتب عددًا أكبر من صفر') },
        { name: 'note', label: 'ملاحظة للشركة (اختياري)', type: 'textarea' },
      ],
      submit: async (v) => {
        await apiRequest(`/platform-admin/assistant-credits/requests/${r.id}/approve`, { method: 'POST', body: { requests: intOf(v.requests), ...(v.note ? { note: v.note } : {}) } });
        toast(`شُحن رصيد ${r.companyName}`, 'good');
        await reload();
      },
    });
  }

  async function reject(r: CreditRequest & { companyName: string }) {
    await openDialog({
      title: `رفض شحن ${r.companyName}`,
      sub: 'السبب سيظهر للشركة في صفحة رصيد المساعد، فاكتبه بوضوح.',
      confirmLabel: 'ارفض',
      danger: true,
      fields: [{ name: 'note', label: 'السبب', type: 'textarea', required: true }],
      submit: async (v) => {
        await apiRequest(`/platform-admin/assistant-credits/requests/${r.id}/reject`, { method: 'POST', body: { note: v.note } });
        toast('رُفض الطلب، وسترى الشركة السبب', 'good');
        await reload();
      },
    });
  }

  async function grant(c: CompanyCredit) {
    await openDialog({
      title: `رصيد ${c.name}`,
      sub: `الرصيد الآن ${requestsWord(c.balance)}. اكتب عدد الطلبات التي تضيفها، أو رقمًا بالسالب لتخصم.`,
      confirmLabel: 'احفظ',
      fields: [
        { name: 'requests', label: 'عدد الطلبات', required: true, kind: 'text', check: (v) => (Number.isInteger(intOf(v)) && intOf(v) !== 0 ? null : 'اكتب رقمًا صحيحًا غير الصفر') },
        { name: 'note', label: 'السبب (يظهر للشركة)', type: 'textarea' },
      ],
      submit: async (v) => {
        await apiRequest('/platform-admin/assistant-credits/grant', { method: 'POST', body: { company_id: c.id, requests: intOf(v.requests), note: v.note || undefined } });
        toast('حُفظ الرصيد', 'good');
        await reload();
      },
    });
  }

  async function editPack(p?: CreditPack) {
    await openDialog({
      title: p ? `تعديل ${p.name}` : 'باقة شحن جديدة',
      confirmLabel: 'احفظ',
      fields: [
        { name: 'name', label: 'اسم الباقة', required: true, value: p?.name ?? '', kind: 'text' },
        { name: 'requests', label: 'عدد الطلبات', required: true, value: p ? String(p.requests) : '', check: (v) => (intOf(v) > 0 ? null : 'اكتب عددًا أكبر من صفر') },
        { name: 'price', label: 'السعر', required: true, value: p ? String(p.price) : '', kind: 'number' },
        { name: 'currency', label: 'العملة', type: 'select', value: p?.currency ?? 'EGP', options: [{ value: 'EGP', label: 'جنيه مصري' }, { value: 'SAR', label: 'ريال سعودي' }, { value: 'AED', label: 'درهم إماراتي' }, { value: 'USD', label: 'دولار' }] },
      ],
      submit: async (v) => {
        const body = { name: v.name, requests: intOf(v.requests), price: Number(v.price), currency: v.currency };
        if (p) await apiRequest(`/platform-admin/assistant-credits/packs/${p.id}`, { method: 'PATCH', body });
        else await apiRequest('/platform-admin/assistant-credits/packs', { method: 'POST', body });
        toast('حُفظت الباقة', 'good');
        await reload();
      },
    });
  }

  async function togglePack(p: CreditPack) {
    try {
      await apiRequest(`/platform-admin/assistant-credits/packs/${p.id}`, { method: 'PATCH', body: { active: !p.active } });
      await reload();
    } catch {
      toast('تعذّر الحفظ، حاول مرة أخرى', 'bad');
    }
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'pending', label: `طلبات الشحن (${pending.length})` },
    { key: 'companies', label: 'أرصدة الشركات' },
    { key: 'packs', label: 'باقات الشحن' },
    { key: 'requests', label: 'كل الطلبات' },
  ];

  return (
    <section>
      <h3>رصيد المساعد الذكي</h3>
      <div className="section-tabs" role="tablist" aria-label="رصيد المساعد الذكي">
        {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>)}
      </div>

      {tab === 'pending' &&
        (pending.length === 0 ? (
          <div className="empty"><strong>لا يوجد طلبات شحن مستنية</strong>كل الطلبات رُوجعت.</div>
        ) : (
          <div className="review-grid">
            {pending.map((r) => (
              <div key={r.id} className="card review-card">
                <div className="review-head">
                  <Link href={`/platform/companies/${r.companyId}`} className="company-link">{r.companyName}</Link>
                  <span className="review-amount">{formatMoney(r.amount, r.currency)}</span>
                </div>
                <div className="cell-sub">{r.packName} · {requestsWord(r.requests)}</div>
                <dl className="review-facts">
                  <dt>الطلبات المطلوبة</dt><dd>{requestsWord(r.requests)}</dd>
                  <dt>رقم العملية</dt><dd><bdi>{r.reference || '—'}</bdi></dd>
                  {r.payerPhone && <><dt>حوّل من</dt><dd dir="ltr">{r.payerPhone}</dd></>}
                  {r.note && <><dt>ملاحظة</dt><dd>{r.note}</dd></>}
                  <dt>أُرسل</dt><dd>{formatDate(r.createdAt)}</dd>
                </dl>
                {r.receiptUrl ? (
                  <a href={r.receiptUrl} target="_blank" rel="noopener noreferrer" title="افتح صورة الإيصال كاملة">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="credit-receipt" src={r.receiptUrl} alt={`إيصال تحويل ${r.companyName}`} />
                  </a>
                ) : r.hasReceipt ? <p className="hint">صورة الإيصال غير متاحة الآن</p> : null}
                <div className="review-actions">
                  <button type="button" className="primary" onClick={() => approve(r)}>اقبل</button>
                  <button type="button" className="danger" onClick={() => reject(r)}>ارفض</button>
                </div>
              </div>
            ))}
          </div>
        ))}

      {tab === 'companies' && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الشركة</th><th>الرصيد</th><th>استُخدم هذا الشهر</th><th></th></tr></thead>
            <tbody>
              {data.companies.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/platform/companies/${c.id}`}>{c.name}</Link></td>
                  <td>{c.started ? c.balance : '— (لم يستخدم المساعد بعد)'}</td>
                  <td>{c.usedThisMonth}</td>
                  <td><button type="button" className="link-btn" onClick={() => grant(c)}>إضافة / خصم رصيد</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'packs' && (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الباقة</th><th>الطلبات</th><th>السعر</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                {data.packs.length === 0 ? (
                  <tr><td colSpan={5} className="empty-row">لا توجد باقات بعد؛ أضف باقة لتظهر للشركات</td></tr>
                ) : (
                  data.packs.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.requests}</td>
                      <td>{formatMoney(p.price, p.currency)}</td>
                      <td><span className={`badge tone-${p.active ? 'good' : 'muted'}`}>{p.active ? 'معروضة' : 'متوقفة'}</span></td>
                      <td>
                        <button type="button" className="link-btn" onClick={() => editPack(p)}>تعديل</button>{' '}
                        <button type="button" className="link-btn" onClick={() => togglePack(p)}>{p.active ? 'إيقاف' : 'عرض'}</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <button type="button" className="primary" style={{ marginTop: 12 }} onClick={() => editPack()}>باقة جديدة</button>
        </>
      )}

      {tab === 'requests' && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>أُرسل</th><th>الشركة</th><th>الباقة</th><th>المبلغ</th><th>رقم العملية</th><th>الحالة</th><th>ملاحظة المراجعة</th></tr></thead>
            <tbody>
              {data.requests.length === 0 ? (
                <tr><td colSpan={7} className="empty-row">لا يوجد طلبات شحن بعد</td></tr>
              ) : (
                data.requests.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.createdAt)}</td>
                    <td><Link href={`/platform/companies/${r.companyId}`}>{r.companyName}</Link></td>
                    <td>{r.packName}</td>
                    <td>{formatMoney(r.amount, r.currency)}</td>
                    <td dir="ltr">{r.reference || '—'}{r.receiptUrl && <> · <a href={r.receiptUrl} target="_blank" rel="noopener noreferrer">الإيصال</a></>}</td>
                    <td><span className={`badge tone-${CREDIT_REQUEST_STATUS[r.status].tone}`}>{CREDIT_REQUEST_STATUS[r.status].label}</span></td>
                    <td>{r.reviewNote || '—'}</td>
                  </tr>
                ))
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

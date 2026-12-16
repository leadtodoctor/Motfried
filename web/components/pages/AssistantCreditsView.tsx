'use client';

import { useState } from 'react';
import { CREDIT_REQUEST_STATUS, MOVE_LABEL, requestsWord, type CreditPack, type CreditSummary } from '../../lib/assistant-credits';
import { formatDate, formatMoney, type PaymentMethods, type Tone } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={`badge tone-${tone}`}>{children}</span>;

/**
 * «رصيد المساعد الذكي»: the company's balance of requests (one message to the assistant is one request), the packs on
 * sale, and paying for one by InstaPay. A charge is only a claim until the platform admin approves it.
 */
export function AssistantCreditsView({ initial, methods, canManage }: { initial: CreditSummary; methods: PaymentMethods; canManage: boolean }) {
  const [data, setData] = useState(initial);
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  const pending = data.requests.filter((r) => r.status === 'pending');
  const ip = methods.instapay;

  async function refresh() {
    try {
      setData(await apiRequest<CreditSummary>('/assistant/credits'));
    } catch {
      /* the page keeps what it shows */
    }
  }

  async function buy(pack: CreditPack) {
    if (!ip) return;
    const target = ip.address ? `${ip.address}${ip.account_name ? ` — ${ip.account_name}` : ''}` : ip.account_name ?? 'حساب InstaPay الخاص بنا';
    await openDialog({
      title: `اشحن ${pack.name}`,
      sub:
        `حوّل ${formatMoney(pack.price, pack.currency)} على InstaPay إلى:\n${target}\n\n` +
        `بعد التحويل أدخل رقم العملية. سنراجعه ونضيف ${requestsWord(pack.requests)} إلى رصيدك.`,
      confirmLabel: 'أرسل طلب الشحن',
      fields: [
        { name: 'reference', label: 'رقم العملية في InstaPay', required: true, autoComplete: 'off' },
        { name: 'payer_phone', label: 'رقم الجوال الذي حوّلت منه (اختياري)', type: 'tel', placeholder: '01xxxxxxxxx' },
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' },
      ],
      validate: (v) => (v.reference.trim().length < 4 ? 'اكتب رقم العملية كاملًا' : null),
      submit: async (v) => {
        await apiRequest('/assistant/credits/requests', {
          method: 'POST',
          body: { pack_id: pack.id, reference: v.reference, ...(v.payer_phone && { payer_phone: v.payer_phone }), ...(v.note && { note: v.note }) },
        });
        toast('استلمنا طلب الشحن، وسيُضاف الرصيد بعد مراجعته.', 'good');
        await refresh();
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

  return (
    <div className="billing">
      <section>
        <h3>رصيد المساعد الذكي</h3>
        <div className={`card billing-status edge-${data.balance > 0 ? 'good' : 'critical'}`}>
          <div className="billing-status-head">
            <div>
              <div className="billing-plan-name">{requestsWord(data.balance)}</div>
              <div className="billing-muted">متبقية في رصيد الشركة</div>
            </div>
            <Badge tone={data.balance > 0 ? 'good' : 'critical'}>{data.balance > 0 ? 'متاح' : 'انتهى الرصيد'}</Badge>
          </div>
          <p className="billing-state-text">كل رسالة ترسلها للمساعد الذكي تُحسب طلبًا واحدًا، والضغط على «تأكيد» لتنفيذ مهمة لا يُحسب. أول استخدام للشركة فيه {requestsWord(data.free)} مجانًا.</p>
          <p className="billing-period">استُخدم هذا الشهر: {requestsWord(data.usedThisMonth)}</p>
          {pending.length > 0 && <p className="billing-period">لديك {pending.length === 1 ? 'طلب شحن' : `${pending.length} طلبات شحن`} قيد المراجعة.</p>}
        </div>
      </section>

      <section>
        <h3>باقات الشحن</h3>
        {ip ? (
          <div className="card billing-method">
            <div className="billing-method-main">
              <div className="billing-muted">حوّل على InstaPay إلى</div>
              {ip.address && <div className="billing-address" dir="ltr">{ip.address}</div>}
              {ip.account_name && <div className="billing-muted">باسم {ip.account_name}</div>}
            </div>
            <div className="billing-method-actions">
              {ip.address && <button type="button" onClick={() => copy(ip.address as string)}>انسخ العنوان</button>}
              {ip.url && <a className="pay-open" href={ip.url} target="_blank" rel="noopener noreferrer">افتح InstaPay وحوّل</a>}
            </div>
          </div>
        ) : (
          <p className="hint">طريقة الدفع غير جاهزة بعد. تواصل مع الدعم لشحن الرصيد.</p>
        )}
        {data.packs.length === 0 ? (
          <div className="empty"><strong>لا يوجد باقات شحن متاحة الآن</strong>تواصل مع الدعم لشحن الرصيد.</div>
        ) : (
          <div className="credit-packs">
            {data.packs.map((p) => (
              <div key={p.id} className="card credit-pack">
                <b>{p.name}</b>
                <span className="credit-pack-n">{requestsWord(p.requests)}</span>
                <span className="billing-muted">{formatMoney(p.price, p.currency)}</span>
                {canManage && ip && <button type="button" className="primary" onClick={() => buy(p)}>اشحن</button>}
              </div>
            ))}
          </div>
        )}
        {!canManage && <p className="hint">الشحن لمن لديه صلاحية إدارة الاشتراك والدفع.</p>}
      </section>

      <section>
        <h3>طلبات الشحن</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>التاريخ</th><th>الباقة</th><th>الطلبات</th><th>المبلغ</th><th>رقم العملية</th><th>الحالة</th><th>ملاحظة المراجعة</th></tr></thead>
            <tbody>
              {data.requests.length === 0 ? (
                <tr><td colSpan={7} className="empty-row">لا يوجد طلبات شحن بعد</td></tr>
              ) : (
                data.requests.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.createdAt)}</td>
                    <td>{r.packName}</td>
                    <td>{r.requests}</td>
                    <td>{formatMoney(r.amount, r.currency)}</td>
                    <td dir="ltr">{r.reference}</td>
                    <td><Badge tone={CREDIT_REQUEST_STATUS[r.status].tone}>{CREDIT_REQUEST_STATUS[r.status].label}</Badge></td>
                    <td>{r.reviewNote || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3>حركة الرصيد</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>التاريخ</th><th>الحركة</th><th>الطلبات</th><th>ملاحظة</th></tr></thead>
            <tbody>
              {data.history.length === 0 ? (
                <tr><td colSpan={4} className="empty-row">لا توجد حركة بعد</td></tr>
              ) : (
                data.history.map((h, i) => (
                  <tr key={i}>
                    <td>{formatDate(h.at)}</td>
                    <td>{MOVE_LABEL[h.reason] ?? h.reason}</td>
                    <td dir="ltr">{h.delta > 0 ? `+${h.delta}` : h.delta}</td>
                    <td>{h.note || '—'}</td>
                  </tr>
                ))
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


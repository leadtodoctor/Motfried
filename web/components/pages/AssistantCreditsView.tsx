'use client';

import { useState } from 'react';
import { CREDIT_REQUEST_STATUS, MOVE_LABEL, requestsWord, type CreditPack, type CreditSummary } from '../../lib/assistant-credits';
import { formatDate, formatMoney, type PaymentMethods, type Tone } from '../../lib/billing';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { FileDrop } from '../ui/FileDrop';
import { useToasts } from '../ui/useToasts';

const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={`badge tone-${tone}`}>{children}</span>;

/**
 * «رصيد المساعد الذكي»: the company's balance of requests (one message to the assistant is one request), the packs on
 * sale, and paying for one by InstaPay. A charge is only a claim until the platform admin approves it.
 */
export function AssistantCreditsView({ initial, methods, canManage }: { initial: CreditSummary; methods: PaymentMethods; canManage: boolean }) {
  const [data, setData] = useState(initial);
  const { toast, toasts } = useToasts();
  const pending = data.requests.filter((r) => r.status === 'pending');
  const ip = methods.instapay;

  async function refresh() {
    try {
      setData(await apiRequest<CreditSummary>('/assistant/credits'));
    } catch {
      /* the page keeps what it shows */
    }
  }

  // the charge form: a pack fills it in, or the company writes any number of requests and the amount it sent
  const [pack, setPack] = useState<CreditPack | null>(null);
  const [form, setForm] = useState({ requests: '', amount: '', reference: '', payer_phone: '', note: '' });
  const [receipt, setReceipt] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setForm({ ...form, [k]: e.target.value }); if (k === 'requests' || k === 'amount') setPack(null); };
  const choose = (p: CreditPack) => { setPack(p); setForm({ ...form, requests: String(p.requests), amount: String(p.price) }); setFormError(null); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const requests = Number(form.requests);
    if (!pack && (!Number.isInteger(requests) || requests < 1)) return setFormError('اكتب عدد الطلبات التي تريد شحنها');
    if (!pack && !(Number(form.amount) > 0)) return setFormError('اكتب المبلغ الذي حوّلته');
    if (!receipt && form.reference.trim().length < 4) return setFormError('أرفق صورة إيصال التحويل أو اكتب رقم العملية');
    if (receipt && receipt.size > 8 * 1024 * 1024) return setFormError('صورة الإيصال أكبر من 8 ميجابايت');
    const body = new FormData();
    if (pack) body.append('pack_id', String(pack.id));
    else { body.append('requests', String(requests)); body.append('amount', form.amount); body.append('currency', 'EGP'); }
    if (form.reference.trim()) body.append('reference', form.reference.trim());
    if (form.payer_phone.trim()) body.append('payer_phone', form.payer_phone.trim());
    if (form.note.trim()) body.append('note', form.note.trim());
    if (receipt) body.append('receipt', receipt);
    setSending(true);
    try {
      const res = await fetch('/api/assistant/credits/requests', { method: 'POST', body, cache: 'no-store' }).catch(() => null);
      if (!res) throw new ApiError(0, errorMessage(0, null));
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, out));
      toast('استلمنا طلب الشحن، وسيُضاف الرصيد بعد مراجعته.', 'good');
      setPack(null); setForm({ requests: '', amount: '', reference: '', payer_phone: '', note: '' }); setReceipt(null);
      await refresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذّر إرسال الطلب، حاول مرة أخرى');
    } finally {
      setSending(false);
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
        <h3>اشحن الرصيد</h3>
        {ip ? (
          <div className="card billing-method">
            <div className="billing-method-main">
              <div className="billing-muted">١. حوّل المبلغ على InstaPay إلى</div>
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
        {data.packs.length > 0 && (
          <div className="credit-packs">
            {data.packs.map((p) => (
              <button type="button" key={p.id} className={`card credit-pack${pack?.id === p.id ? ' on' : ''}`} disabled={!canManage || !ip} onClick={() => choose(p)} aria-pressed={pack?.id === p.id}>
                <b>{p.name}</b>
                <span className="credit-pack-n">{requestsWord(p.requests)}</span>
                <span className="billing-muted">{formatMoney(p.price, p.currency)}</span>
              </button>
            ))}
          </div>
        )}
        {canManage && ip ? (
          <form className="card credit-form" onSubmit={submit}>
            <div className="billing-muted">٢. {data.packs.length ? 'اختر باقة أو اكتب العدد الذي تريده،' : 'اكتب عدد الطلبات التي تريدها،'} ثم أرفق إيصال التحويل</div>
            <div className="credit-form-grid">
              <label>عدد الطلبات<input type="number" min={1} inputMode="numeric" value={form.requests} onChange={set('requests')} placeholder="مثلًا 100" /></label>
              <label>المبلغ الذي حوّلته (جنيه)<input type="number" min={1} step="0.01" inputMode="decimal" value={form.amount} onChange={set('amount')} placeholder="مثلًا 250" /></label>
              <label>رقم العملية في InstaPay<input type="text" dir="ltr" autoComplete="off" value={form.reference} onChange={set('reference')} placeholder="اختياري إن أرفقت صورة الإيصال" /></label>
              <label>رقم الجوال الذي حوّلت منه<input type="tel" dir="ltr" value={form.payer_phone} onChange={set('payer_phone')} placeholder="اختياري" /></label>
            </div>
            <FileDrop file={receipt} onFile={setReceipt} accept="image/png,image/jpeg,image/webp" title="صورة إيصال التحويل" hint="اسحب الصورة هنا أو اضغط لاختيارها (JPG أو PNG، حتى 8 ميجابايت)" icon="receipt_long" fileIcon="image" disabled={sending} />
            <label>ملاحظة (اختياري)<textarea rows={2} value={form.note} onChange={set('note')} /></label>
            {pack && <p className="billing-muted">باقة {pack.name}: {requestsWord(pack.requests)} بـ {formatMoney(pack.price, pack.currency)}</p>}
            {formError && <p className="credit-form-error" role="alert">{formError}</p>}
            <button type="submit" className="primary" disabled={sending}>{sending ? 'جارٍ الإرسال…' : 'أرسل طلب الشحن'}</button>
            <p className="hint">يراجع فريقنا التحويل ويضيف الطلبات إلى رصيدك، وستجد حالة الطلب في الجدول أدناه.</p>
          </form>
        ) : (
          !canManage && <p className="hint">الشحن لمن لديه صلاحية إدارة الاشتراك والدفع.</p>
        )}
      </section>

      <section>
        <h3>طلبات الشحن</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>التاريخ</th><th>الباقة</th><th>الطلبات</th><th>المبلغ</th><th>رقم العملية / الإيصال</th><th>الحالة</th><th>ملاحظة المراجعة</th></tr></thead>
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
                    <td dir="ltr">{r.reference || (r.hasReceipt ? 'صورة إيصال' : '—')}</td>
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
      {toasts}
    </div>
  );
}


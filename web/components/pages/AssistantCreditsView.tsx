'use client';

import { useState } from 'react';
import { CREDIT_REQUEST_STATUS, MOVE_LABEL, requestsWord, type CreditPack, type CreditSummary } from '../../lib/assistant-credits';
import { formatDate, formatMoney, type PaymentMethods, type Tone } from '../../lib/billing';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { FileDrop } from '../ui/FileDrop';
import { useToasts } from '../ui/useToasts';

const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={`badge tone-${tone}`}>{children}</span>;
const Icon = ({ name }: { name: string }) => <span className="material-symbols-outlined" aria-hidden="true">{name}</span>;

/** Ways to pay for a charge. Only the ready ones can be picked; the rest show what is coming. */
type MethodId = 'instapay' | 'paymob';
const METHODS: { id: MethodId; icon: string; title: string; sub: string }[] = [
  { id: 'instapay', icon: 'account_balance', title: 'InstaPay', sub: 'تحويل ثم إرفاق الإيصال، ويُضاف الرصيد بعد المراجعة' },
  { id: 'paymob', icon: 'credit_card', title: 'بطاقة بنكية أو محفظة', sub: 'دفع إلكتروني فوري عبر Paymob' },
];
const QUICK = [50, 100, 250, 500];

/**
 * «رصيد المساعد الذكي»: the company's balance of requests (one message to the assistant is one request), kept apart
 * from the platform subscription, and a checkout to charge it: how many requests, how to pay, and the proof. A charge
 * by transfer is only a claim until the platform admin approves it.
 */
export function AssistantCreditsView({ initial, methods, canManage }: { initial: CreditSummary; methods: PaymentMethods; canManage: boolean }) {
  const [data, setData] = useState(initial);
  const { toast, toasts } = useToasts();
  const pending = data.requests.filter((r) => r.status === 'pending');
  const ip = methods.instapay;
  const ready: Record<MethodId, boolean> = { instapay: !!ip, paymob: false };

  const [pack, setPack] = useState<CreditPack | null>(null);
  const [count, setCount] = useState('');
  const [method, setMethod] = useState<MethodId | null>(ip ? 'instapay' : null);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<'requests' | 'history'>(pending.length ? 'requests' : 'history');

  const requests = pack ? pack.requests : Number(count) || 0;
  const pay = pack ? pack.price : Number(amount) || 0;
  const currency = pack?.currency ?? 'EGP';

  async function refresh() {
    try {
      setData(await apiRequest<CreditSummary>('/assistant/credits'));
    } catch {
      /* the page keeps what it shows */
    }
  }

  function pickPack(p: CreditPack) { setPack(p); setCount(''); setFormError(null); }
  function custom(v: string) { setPack(null); setCount(v.replace(/[^\d]/g, '').slice(0, 6)); setFormError(null); }
  function step(d: number) { custom(String(Math.max(1, (pack ? pack.requests : Number(count) || 0) + d))); }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('تم النسخ', 'good');
    } catch {
      toast('تعذّر النسخ، انسخه يدويًا', 'bad');
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (requests < 1) return setFormError('اختر باقة أو اكتب عدد الطلبات');
    if (method !== 'instapay') return setFormError('اختر طريقة الدفع');
    if (!pack && !(pay > 0)) return setFormError('اكتب المبلغ الذي حوّلته');
    if (!receipt && reference.trim().length < 4) return setFormError('أرفق صورة الإيصال أو اكتب رقم العملية');
    if (receipt && receipt.size > 8 * 1024 * 1024) return setFormError('صورة الإيصال أكبر من 8 ميجابايت');
    const body = new FormData();
    body.append('method', method);
    if (pack) body.append('pack_id', String(pack.id));
    else { body.append('requests', String(requests)); body.append('amount', amount); body.append('currency', 'EGP'); }
    if (reference.trim()) body.append('reference', reference.trim());
    if (phone.trim()) body.append('payer_phone', phone.trim());
    if (note.trim()) body.append('note', note.trim());
    if (receipt) body.append('receipt', receipt);
    setSending(true);
    try {
      const res = await fetch('/api/assistant/credits/requests', { method: 'POST', body, cache: 'no-store' }).catch(() => null);
      if (!res) throw new ApiError(0, errorMessage(0, null));
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, out));
      toast('استلمنا طلب الشحن، وسيُضاف الرصيد بعد مراجعة التحويل.', 'good');
      setPack(null); setCount(''); setAmount(''); setReference(''); setPhone(''); setNote(''); setReceipt(null);
      setTab('requests');
      await refresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'تعذّر إرسال الطلب، حاول مرة أخرى');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="ac">
      <header className="ac-head">
        <h2>رصيد المساعد الذكي</h2>
        <p>رصيد منفصل عن اشتراك المنصة: الاشتراك يفتح النظام لفريقك، والرصيد يُستهلك مع رسائل المساعد الذكي فقط.</p>
      </header>

      <section className={`ac-hero${data.balance > 0 ? '' : ' empty'}`}>
        <div className="ac-hero-main">
          <span className="ac-hero-icon"><Icon name="smart_toy" /></span>
          <div className="ac-hero-text">
            <div className="ac-hero-label">الرصيد المتبقي</div>
            <div className="ac-hero-n"><bdi>{data.balance}</bdi> <small>طلب</small></div>
          </div>
          <Badge tone={data.balance > 0 ? 'good' : 'critical'}>{data.balance > 0 ? 'متاح' : 'انتهى الرصيد'}</Badge>
        </div>
        <dl className="ac-stats">
          <div><dt>استُخدم هذا الشهر</dt><dd>{data.usedThisMonth}</dd></div>
          <div><dt>طلبات شحن قيد المراجعة</dt><dd>{pending.length}</dd></div>
          <div><dt>مجانًا مع أول استخدام</dt><dd>{data.free}</dd></div>
        </dl>
        <p className="ac-hero-note"><Icon name="info" />كل رسالة ترسلها للمساعد تُحسب طلبًا واحدًا، والضغط على «تأكيد» لتنفيذ مهمة لا يُحسب، والطلب الذي لم يُرد عليه يعود لرصيدك.</p>
      </section>

      {canManage ? (
        <form className="ac-checkout" onSubmit={submit}>
          <div className="ac-steps">
            <section className="ac-step">
              <h3><span className="ac-step-n">1</span>كم طلبًا تريد؟</h3>
              {data.packs.length > 0 && (
                <div className="ac-packs">
                  {data.packs.map((p) => (
                    <button type="button" key={p.id} className={`ac-pack${pack?.id === p.id ? ' on' : ''}`} aria-pressed={pack?.id === p.id} onClick={() => pickPack(p)}>
                      <span className="ac-pack-name">{p.name}</span>
                      <span className="ac-pack-n"><bdi>{p.requests}</bdi> طلب</span>
                      <span className="ac-pack-price">{formatMoney(p.price, p.currency)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className={`ac-custom${!pack && count ? ' on' : ''}`}>
                <span className="ac-custom-label">{data.packs.length ? 'أو اكتب العدد الذي تريده' : 'اكتب عدد الطلبات'}</span>
                <div className="ac-stepper">
                  <button type="button" onClick={() => step(-10)} aria-label="أقل بعشرة">−</button>
                  <input type="text" inputMode="numeric" dir="ltr" value={pack ? '' : count} onChange={(e) => custom(e.target.value)} placeholder={pack ? String(pack.requests) : '100'} aria-label="عدد الطلبات" />
                  <button type="button" onClick={() => step(10)} aria-label="أكثر بعشرة">+</button>
                </div>
                <div className="ac-chips">
                  {QUICK.map((q) => <button type="button" key={q} className={!pack && Number(count) === q ? 'on' : ''} onClick={() => custom(String(q))}>{q}</button>)}
                </div>
              </div>
            </section>

            <section className="ac-step">
              <h3><span className="ac-step-n">2</span>طريقة الدفع</h3>
              <div className="ac-methods" role="radiogroup" aria-label="طريقة الدفع">
                {METHODS.map((m) => (
                  <button type="button" role="radio" key={m.id} aria-checked={method === m.id} disabled={!ready[m.id]} className={`ac-method${method === m.id ? ' on' : ''}`} onClick={() => setMethod(m.id)}>
                    <span className="ac-method-icon"><Icon name={m.icon} /></span>
                    <span className="ac-method-text"><b>{m.title}</b><small>{m.sub}</small></span>
                    {!ready[m.id] && <span className="ac-soon">{m.id === 'instapay' ? 'غير جاهزة' : 'قريبًا'}</span>}
                  </button>
                ))}
              </div>
              {!ip && <p className="hint">لا توجد طريقة دفع جاهزة الآن. تواصل مع الدعم لشحن الرصيد.</p>}
            </section>

            {method === 'instapay' && ip && (
              <section className="ac-step">
                <h3><span className="ac-step-n">3</span>حوّل ثم أرفق الإيصال</h3>
                <div className="ac-pay-to">
                  <div className="ac-pay-info">
                    <small>حوّل {pay > 0 ? <b>{formatMoney(pay, currency)}</b> : 'المبلغ'} على InstaPay إلى</small>
                    {ip.address && <strong dir="ltr">{ip.address}</strong>}
                    {ip.account_name && <small>باسم {ip.account_name}</small>}
                  </div>
                  <div className="ac-pay-actions">
                    {ip.address && <button type="button" onClick={() => copy(ip.address as string)}><Icon name="content_copy" />نسخ</button>}
                    {ip.url && <a href={ip.url} target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" />افتح InstaPay</a>}
                  </div>
                </div>
                {!pack && (
                  <label className="ac-field">
                    <span>المبلغ الذي حوّلته</span>
                    <div className="ac-money"><input type="text" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))} placeholder="0" /><em>جنيه</em></div>
                  </label>
                )}
                <FileDrop file={receipt} onFile={setReceipt} accept="image/png,image/jpeg,image/webp" title="صورة إيصال التحويل" hint="اسحب الصورة هنا أو اضغط لاختيارها · JPG أو PNG حتى 8 ميجابايت" icon="receipt_long" fileIcon="image" disabled={sending} />
                <div className="ac-row">
                  <label className="ac-field"><span>رقم العملية <i>(إن لم ترفق صورة)</i></span><input type="text" dir="ltr" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} /></label>
                  <label className="ac-field"><span>رقم الجوال الذي حوّلت منه <i>(اختياري)</i></span><input type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" /></label>
                </div>
                <label className="ac-field"><span>ملاحظة <i>(اختياري)</i></span><input type="text" value={note} onChange={(e) => setNote(e.target.value)} /></label>
              </section>
            )}
          </div>

          <aside className="ac-summary">
            <h3>ملخص الشحن</h3>
            <dl>
              <div><dt>الطلبات</dt><dd>{requests > 0 ? requestsWord(requests) : '—'}</dd></div>
              <div><dt>الباقة</dt><dd>{pack?.name ?? (requests > 0 ? 'عدد مخصّص' : '—')}</dd></div>
              <div><dt>طريقة الدفع</dt><dd>{METHODS.find((m) => m.id === method)?.title ?? '—'}</dd></div>
              <div className="ac-total"><dt>المبلغ</dt><dd>{pay > 0 ? formatMoney(pay, currency) : '—'}</dd></div>
              <div><dt>الرصيد بعد الشحن</dt><dd>{requests > 0 ? requestsWord(data.balance + requests) : '—'}</dd></div>
            </dl>
            {formError && <p className="ac-error" role="alert">{formError}</p>}
            <button type="submit" className="primary" disabled={sending || !method}>{sending ? 'جارٍ الإرسال…' : 'أرسل طلب الشحن'}</button>
            <p className="hint">يُضاف الرصيد بعد أن يراجع فريقنا التحويل، وتتابع حالة الطلب في «طلبات الشحن».</p>
          </aside>
        </form>
      ) : (
        <p className="hint ac-nomanage">شحن الرصيد لمن لديه صلاحية إدارة الاشتراك والدفع.</p>
      )}

      <section className="ac-log">
        <div className="section-tabs" role="tablist" aria-label="السجل">
          <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>طلبات الشحن{pending.length ? ` (${pending.length})` : ''}</button>
          <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>حركة الرصيد</button>
        </div>
        <div className="table-wrap">
          {tab === 'requests' ? (
            <table>
              <thead><tr><th>التاريخ</th><th>الطلبات</th><th>المبلغ</th><th>الإثبات</th><th>الحالة</th><th>ملاحظة المراجعة</th></tr></thead>
              <tbody>
                {data.requests.length === 0 ? (
                  <tr><td colSpan={6} className="empty-row">لا يوجد طلبات شحن بعد</td></tr>
                ) : (
                  data.requests.map((r) => (
                    <tr key={r.id}>
                      <td>{formatDate(r.createdAt)}</td>
                      <td>{requestsWord(r.requests)}<div className="cell-sub">{r.packName}</div></td>
                      <td>{formatMoney(r.amount, r.currency)}</td>
                      <td>{r.reference ? <bdi>{r.reference}</bdi> : r.hasReceipt ? 'صورة إيصال' : '—'}</td>
                      <td><Badge tone={CREDIT_REQUEST_STATUS[r.status].tone}>{CREDIT_REQUEST_STATUS[r.status].label}</Badge></td>
                      <td>{r.reviewNote || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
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
                      <td dir="ltr" className={h.delta > 0 ? 'ac-plus' : 'ac-minus'}>{h.delta > 0 ? `+${h.delta}` : h.delta}</td>
                      <td>{h.note || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
      {toasts}
    </div>
  );
}

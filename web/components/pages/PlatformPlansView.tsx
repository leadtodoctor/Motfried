'use client';

import { useState } from 'react';
import { displayToFeatures, featureLines, formatMoney, INTERVAL, planDisplay, type Plan, type PlanPrice } from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import { slugFor } from '../../lib/platform';
import { useDialogs, type DialogField, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

/** The limits a plan can set, as the billing page names them; empty means no limit. */
const LIMIT_FIELDS: { key: string; label: string }[] = [
  { key: 'max_users', label: 'أقصى عدد مستخدمين (الحسابات)' },
  { key: 'max_doctors', label: 'أقصى عدد أطباء' },
  { key: 'max_campaigns', label: 'أقصى عدد حملات' },
  { key: 'max_sheet_links', label: 'أقصى عدد ربط Google Sheet' },
  { key: 'max_lead_sources', label: 'أقصى عدد مصادر عملاء محتملين' },
  { key: 'max_calls_per_month', label: 'مكالمات في الشهر' },
  { key: 'max_contacts_per_month', label: 'عملاء جداد في الشهر' },
];

const digits = /^\d*$/;

/**
 * The plans companies can buy and their prices. A plan no company has ever subscribed to can be deleted; one in use is
 * switched off instead, so the companies on it keep pointing at it. «الباقة التجريبية» is what every new company
 * starts on: it is never offered for purchase, cannot be renewed, switched off or deleted, and only its words and
 * limits are edited here.
 */
export function PlatformPlansView({ initial }: { initial: Plan[] }) {
  const [plans, setPlans] = useState(initial);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  const reload = async () => setPlans(await apiRequest<Plan[]>('/plans'));

  async function attempt(run: () => Promise<void>) {
    try {
      await run();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  const planFields = (p?: Plan): DialogField[] => [
    { name: 'name', label: 'اسم الباقة', kind: 'text', maxLength: 100, required: true, value: p?.name },
    { name: 'description', label: 'وصف قصير (اختياري)', type: 'textarea', value: p?.description ?? '' },
    { name: 'tagline', label: 'سطر تحت اسم الباقة (اختياري)', placeholder: 'مثال: للفرق الصغيرة التي تبدأ', value: planDisplay(p?.features).tagline },
    { name: 'popular', label: 'تمييز الباقة', type: 'select', value: planDisplay(p?.features).popular ? 'yes' : 'no', options: [{ value: 'no', label: 'عادية' }, { value: 'yes', label: 'الأكثر اختيارًا' }] },
    { name: 'bullets', label: 'مزايا تظهر في البطاقة (كل ميزة في سطر)', type: 'textarea', value: planDisplay(p?.features).bullets.join('\n') },
    ...LIMIT_FIELDS.map((f) => ({ name: f.key, label: `${f.label} (فارغ = دون حد)`, value: p?.features?.[f.key] != null ? String(p.features[f.key]) : '' })),
  ];

  const checkLimits = (v: DialogValues) => (LIMIT_FIELDS.some((f) => !digits.test(v[f.key])) ? 'الحدود يجب أن تكون أرقامًا فقط' : null);

  /** Known limits from the form; any other feature keys the plan already had are kept as they are. */
  const featuresFrom = (v: DialogValues, previous: Record<string, unknown> | null = null) => {
    const out: Record<string, unknown> = { ...(previous ?? {}) };
    for (const f of LIMIT_FIELDS) {
      if (v[f.key]) out[f.key] = Number(v[f.key]);
      else delete out[f.key];
    }
    const display = displayToFeatures({ tagline: v.tagline, popular: v.popular === 'yes', bullets: (v.bullets ?? '').split('\n') });
    if (display) out._display = display;
    else delete out._display;
    return out;
  };

  async function addPlan() {
    await openDialog({
      title: 'باقة جديدة',
      sub: 'بعد إنشائها أضف لها سعرًا شهريًا أو سنويًا لتتمكن الشركات من الاشتراك فيها.',
      confirmLabel: 'إنشاء',
      fields: planFields(),
      validate: checkLimits,
      submit: async (v) => {
        await apiRequest('/plans', {
          method: 'POST',
          body: { name: v.name, slug: slugFor(v.name, plans.map((p) => (p as Plan & { slug?: string }).slug ?? '')), description: v.description || undefined, features: featuresFrom(v), is_active: true },
        });
        toast(`أُنشئت باقة ${v.name}`, 'good');
        await reload();
      },
    });
  }

  async function editPlan(p: Plan) {
    await openDialog({
      title: `تعديل ${p.name}`,
      confirmLabel: 'حفظ',
      fields: planFields(p),
      validate: checkLimits,
      submit: async (v) => {
        await apiRequest(`/plans/${p.id}`, { method: 'PATCH', body: { name: v.name, description: v.description, features: featuresFrom(v, p.features) } });
        toast('حُفظت الباقة', 'good');
        await reload();
      },
    });
  }

  async function togglePlan(p: Plan) {
    const off = p.is_active;
    const ok = await confirmDialog(off ? `إيقاف ${p.name}` : `تفعيل ${p.name}`, {
      sub: off ? 'الباقة ستختفي من صفحة الاشتراك للشركات الجديدة. الشركات المشتركة فيها تبقى كما هي.' : 'الباقة ستعود تظهر للشركات في صفحة الاشتراك.',
      confirmLabel: off ? 'أوقف' : 'فعّل',
      danger: off,
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/plans/${p.id}`, { method: 'PATCH', body: { is_active: !off } });
      toast(off ? `أُوقفت ${p.name}` : `فُعِّلت ${p.name}`, 'good');
      await reload();
    });
  }

  async function removePlan(p: Plan) {
    const ok = await confirmDialog(`حذف ${p.name}`, {
      sub: 'ستُحذف الباقة وأسعارها نهائيًا. إن كانت شركة مشتركة فيها الآن أو سابقًا فلن تُحذف، ويمكنك إيقافها بدلًا من ذلك.',
      confirmLabel: 'احذف',
      danger: true,
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/plans/${p.id}`, { method: 'DELETE' });
      toast(`حُذفت ${p.name}`, 'good');
      await reload();
    });
  }

  async function addPrice(p: Plan) {
    await openDialog({
      title: `سعر جديد لـ${p.name}`,
      confirmLabel: 'إضافة',
      fields: [
        { name: 'amount', label: 'المبلغ', kind: 'number', required: true, placeholder: '299' },
        { name: 'interval', label: 'كل', type: 'select', value: 'month', options: [{ value: 'month', label: 'شهر' }, { value: 'year', label: 'سنة' }] },
        { name: 'currency', label: 'العملة', type: 'select', value: 'EGP', options: [{ value: 'EGP', label: 'جنيه مصري' }, { value: 'USD', label: 'دولار' }, { value: 'SAR', label: 'ريال سعودي' }, { value: 'AED', label: 'درهم إماراتي' }] },
      ],
      validate: (v) => (!/^\d+(\.\d{1,2})?$/.test(v.amount) || Number(v.amount) <= 0 ? 'أدخل مبلغًا أكبر من صفر' : null),
      submit: async (v) => {
        await apiRequest('/plan-prices', { method: 'POST', body: { plan_id: p.id, amount: Number(v.amount), currency: v.currency, interval: v.interval, is_active: true } });
        toast('أُضيف السعر', 'good');
        await reload();
      },
    });
  }

  async function editPrice(p: Plan, price: PlanPrice) {
    await openDialog({
      title: `تعديل سعر ${p.name}`,
      sub: 'سيُطبَّق السعر الجديد على كل دفعة قادمة، حتى للمشتركين الحاليين. لتطبيقه على الجدد فقط أوقف هذا السعر وأضف سعرًا جديدًا.',
      confirmLabel: 'حفظ',
      fields: [{ name: 'amount', label: `المبلغ (${INTERVAL[price.interval]?.every ?? price.interval})`, kind: 'number', required: true, value: String(Number(price.amount)) }],
      validate: (v) => (!/^\d+(\.\d{1,2})?$/.test(v.amount) || Number(v.amount) <= 0 ? 'أدخل مبلغًا أكبر من صفر' : null),
      submit: async (v) => {
        await apiRequest(`/plan-prices/${price.id}`, { method: 'PATCH', body: { amount: Number(v.amount) } });
        toast('حُفظ السعر', 'good');
        await reload();
      },
    });
  }

  async function togglePrice(price: PlanPrice) {
    await attempt(async () => {
      await apiRequest(`/plan-prices/${price.id}`, { method: 'PATCH', body: { is_active: !price.is_active } });
      toast(price.is_active ? 'أُوقف السعر' : 'فُعِّل السعر', 'good');
      await reload();
    });
  }

  return (
    <section>
      <div className="section-head">
        <h3>الباقات والأسعار</h3>
        <button type="button" className="primary" onClick={addPlan}>
          + باقة جديدة
        </button>
      </div>
      <p className="hint">الباقات الفعّالة فقط هي التي تظهر للشركات في صفحة الاشتراك. تُحذف الباقة التي لم تشترك فيها أي شركة؛ أما الباقة المستخدمة فتُوقف حتى لا تتأثر الشركات المشتركة فيها. تبدأ كل شركة جديدة بالباقة التجريبية، ولا يمكن تجديدها.</p>

      {plans.length === 0 ? (
        <div className="empty">
          <strong>لا يوجد باقات بعد</strong>أنشئ أول باقة لتتمكن الشركات من الاشتراك.
        </div>
      ) : (
        <div className="plan-grid">
          {plans.map((p) => (
            <div key={p.id} className={`card plan-card${p.is_active ? '' : ' plan-off'}`}>
              <div className="plan-card-head">
                <strong>{p.name}</strong>
                <span className="row-actions">
                  {p.is_trial ? (
                    <span className="badge tone-brand">تجريبية · تلقائية لكل شركة جديدة</span>
                  ) : (
                    <>
                      {planDisplay(p.features).popular && <span className="badge tone-brand">الأكثر اختيارًا</span>}
                      <span className={`badge tone-${p.is_active ? 'good' : 'muted'}`}>{p.is_active ? 'ظاهرة' : 'متوقفة'}</span>
                    </>
                  )}
                </span>
              </div>
              {p.description && <p className="billing-muted">{p.description}</p>}
              {featureLines(p.features).length > 0 ? (
                <ul className="plan-features">
                  {featureLines(p.features).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              ) : (
                <p className="billing-muted">دون حدود</p>
              )}
              <div className="plan-prices">
                {p.is_trial && <p className="billing-muted">مجانية، ومدتها تحددها إعدادات الخادم (7 أيام افتراضيًا). لا تظهر في صفحة الاشتراك ولا يمكن تجديدها.</p>}
                {!p.is_trial && p.plan_prices.length === 0 && <p className="billing-muted">ليس لها سعر بعد: لن تظهر للشركات.</p>}
                {!p.is_trial && p.plan_prices.map((price) => (
                  <div key={price.id} className={`plan-price${price.is_active ? '' : ' price-off'}`}>
                    <div>
                      <span className="plan-amount">{formatMoney(price.amount, price.currency)}</span>
                      <span className="billing-muted"> / {INTERVAL[price.interval]?.per ?? price.interval}</span>
                      {!price.is_active && <span className="badge tone-muted" style={{ marginInlineStart: 6 }}>متوقف</span>}
                    </div>
                    <div className="row-actions">
                      <button type="button" onClick={() => editPrice(p, price)}>
                        تعديل
                      </button>
                      <button type="button" onClick={() => togglePrice(price)}>
                        {price.is_active ? 'إيقاف' : 'تفعيل'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row-actions plan-admin-actions">
                {!p.is_trial && (
                  <button type="button" onClick={() => addPrice(p)}>
                    + سعر
                  </button>
                )}
                <button type="button" onClick={() => editPlan(p)}>
                  تعديل الباقة
                </button>
                {!p.is_trial && (
                  <>
                    <button type="button" className={p.is_active ? 'danger' : undefined} onClick={() => togglePlan(p)}>
                      {p.is_active ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button type="button" className="danger" onClick={() => removePlan(p)}>
                      حذف
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

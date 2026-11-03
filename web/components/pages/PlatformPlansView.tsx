'use client';

import { useState } from 'react';
import { featureLines, formatMoney, INTERVAL, type Plan, type PlanPrice } from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import { slugFor } from '../../lib/platform';
import { useDialogs, type DialogField, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

/** The limits a plan can set, as the billing page names them; empty means no limit. */
const LIMIT_FIELDS: { key: string; label: string }[] = [
  { key: 'max_users', label: 'أقصى عدد مستخدمين' },
  { key: 'max_lead_sources', label: 'أقصى عدد مصادر ليدز' },
  { key: 'max_calls_per_month', label: 'مكالمات في الشهر' },
  { key: 'max_contacts_per_month', label: 'عملاء جداد في الشهر' },
];

const digits = /^\d*$/;

/**
 * The plans companies can buy and their prices. Plans and prices are switched off rather than deleted: companies
 * already subscribed to them keep pointing at them.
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
      toast(e instanceof ApiError ? e.message : 'حصلت مشكلة، جرّب تاني', 'bad');
    }
  }

  const planFields = (p?: Plan): DialogField[] => [
    { name: 'name', label: 'اسم الباقة', required: true, value: p?.name },
    { name: 'description', label: 'وصف قصير (اختياري)', type: 'textarea', value: p?.description ?? '' },
    ...LIMIT_FIELDS.map((f) => ({ name: f.key, label: `${f.label} (فاضي = من غير حد)`, value: p?.features?.[f.key] != null ? String(p.features[f.key]) : '' })),
  ];

  const checkLimits = (v: DialogValues) => (LIMIT_FIELDS.some((f) => !digits.test(v[f.key])) ? 'الحدود لازم تكون أرقام بس' : null);

  /** Known limits from the form; any other feature keys the plan already had are kept as they are. */
  const featuresFrom = (v: DialogValues, previous: Record<string, unknown> | null = null) => {
    const out: Record<string, unknown> = { ...(previous ?? {}) };
    for (const f of LIMIT_FIELDS) {
      if (v[f.key]) out[f.key] = Number(v[f.key]);
      else delete out[f.key];
    }
    return out;
  };

  async function addPlan() {
    await openDialog({
      title: 'باقة جديدة',
      sub: 'بعد ما تعملها ضيف لها سعر شهري أو سنوي عشان الشركات تقدر تشترك فيها.',
      confirmLabel: 'إنشاء',
      fields: planFields(),
      validate: checkLimits,
      submit: async (v) => {
        await apiRequest('/plans', {
          method: 'POST',
          body: { name: v.name, slug: slugFor(v.name, plans.map((p) => (p as Plan & { slug?: string }).slug ?? '')), description: v.description || undefined, features: featuresFrom(v), is_active: true },
        });
        toast(`اتعملت باقة ${v.name}`, 'good');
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
        toast('اتحفظت الباقة', 'good');
        await reload();
      },
    });
  }

  async function togglePlan(p: Plan) {
    const off = p.is_active;
    const ok = await confirmDialog(off ? `إيقاف ${p.name}` : `تفعيل ${p.name}`, {
      sub: off ? 'الباقة هتختفي من صفحة الاشتراك للشركات الجديدة. الشركات المشتركة فيها بتفضل زي ما هي.' : 'الباقة هترجع تظهر للشركات في صفحة الاشتراك.',
      confirmLabel: off ? 'أوقف' : 'فعّل',
      danger: off,
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/plans/${p.id}`, { method: 'PATCH', body: { is_active: !off } });
      toast(off ? `اتوقفت ${p.name}` : `اتفعّلت ${p.name}`, 'good');
      await reload();
    });
  }

  async function addPrice(p: Plan) {
    await openDialog({
      title: `سعر جديد لـ${p.name}`,
      confirmLabel: 'إضافة',
      fields: [
        { name: 'amount', label: 'المبلغ', required: true, placeholder: '299' },
        { name: 'interval', label: 'كل', type: 'select', value: 'month', options: [{ value: 'month', label: 'شهر' }, { value: 'year', label: 'سنة' }] },
        { name: 'currency', label: 'العملة', type: 'select', value: 'EGP', options: [{ value: 'EGP', label: 'جنيه مصري' }, { value: 'USD', label: 'دولار' }, { value: 'SAR', label: 'ريال سعودي' }, { value: 'AED', label: 'درهم إماراتي' }] },
      ],
      validate: (v) => (!/^\d+(\.\d{1,2})?$/.test(v.amount) || Number(v.amount) <= 0 ? 'اكتب المبلغ رقم أكبر من صفر' : null),
      submit: async (v) => {
        await apiRequest('/plan-prices', { method: 'POST', body: { plan_id: p.id, amount: Number(v.amount), currency: v.currency, interval: v.interval, is_active: true } });
        toast('اتضاف السعر', 'good');
        await reload();
      },
    });
  }

  async function editPrice(p: Plan, price: PlanPrice) {
    await openDialog({
      title: `تعديل سعر ${p.name}`,
      sub: 'السعر الجديد هيتطبق على أي دفع جاي للسعر ده، حتى للشركات المشتركة فيه دلوقتي. لو عايز السعر الجديد للجداد بس: أوقف السعر ده وضيف سعر جديد.',
      confirmLabel: 'حفظ',
      fields: [{ name: 'amount', label: `المبلغ (${INTERVAL[price.interval]?.every ?? price.interval})`, required: true, value: String(Number(price.amount)) }],
      validate: (v) => (!/^\d+(\.\d{1,2})?$/.test(v.amount) || Number(v.amount) <= 0 ? 'اكتب المبلغ رقم أكبر من صفر' : null),
      submit: async (v) => {
        await apiRequest(`/plan-prices/${price.id}`, { method: 'PATCH', body: { amount: Number(v.amount) } });
        toast('اتحفظ السعر', 'good');
        await reload();
      },
    });
  }

  async function togglePrice(price: PlanPrice) {
    await attempt(async () => {
      await apiRequest(`/plan-prices/${price.id}`, { method: 'PATCH', body: { is_active: !price.is_active } });
      toast(price.is_active ? 'اتوقف السعر' : 'اتفعّل السعر', 'good');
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
      <p className="hint">الباقات الشغالة بس هي اللي بتظهر للشركات في صفحة الاشتراك. الإيقاف بدل المسح، عشان الشركات المشتركة فيها ماتتأثرش.</p>

      {plans.length === 0 ? (
        <div className="empty">
          <strong>مفيش باقات لسه</strong>اعمل أول باقة عشان الشركات تقدر تشترك.
        </div>
      ) : (
        <div className="plan-grid">
          {plans.map((p) => (
            <div key={p.id} className={`card plan-card${p.is_active ? '' : ' plan-off'}`}>
              <div className="plan-card-head">
                <strong>{p.name}</strong>
                <span className={`badge tone-${p.is_active ? 'good' : 'muted'}`}>{p.is_active ? 'ظاهرة' : 'متوقفة'}</span>
              </div>
              {p.description && <p className="billing-muted">{p.description}</p>}
              {featureLines(p.features).length > 0 ? (
                <ul className="plan-features">
                  {featureLines(p.features).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              ) : (
                <p className="billing-muted">من غير حدود</p>
              )}
              <div className="plan-prices">
                {p.plan_prices.length === 0 && <p className="billing-muted">مالهاش سعر لسه: مش هتظهر للشركات.</p>}
                {p.plan_prices.map((price) => (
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
                <button type="button" onClick={() => addPrice(p)}>
                  + سعر
                </button>
                <button type="button" onClick={() => editPlan(p)}>
                  تعديل الباقة
                </button>
                <button type="button" className={p.is_active ? 'danger' : undefined} onClick={() => togglePlan(p)}>
                  {p.is_active ? 'إيقاف' : 'تفعيل'}
                </button>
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

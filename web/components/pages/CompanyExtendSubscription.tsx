'use client';

import { useRouter } from 'next/navigation';
import { ApiError, apiRequest } from '../../lib/http';
import { useDialogs, type DialogField } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const UNITS = [
  { value: 'day', label: 'يوم' },
  { value: 'month', label: 'شهر' },
  { value: 'year', label: 'سنة' },
];
const MAX: Record<string, number> = { day: 3650, month: 120, year: 10 };

export interface PlanOption {
  value: string;
  label: string;
  /** A plan made for one company: offered for that company only. */
  companyId?: string | null;
}

const durationFields = (amountLabel: string): DialogField[] => [
  { name: 'amount', label: amountLabel, type: 'tel', kind: 'number', required: true, placeholder: 'مثلًا 30', autoComplete: 'off' },
  { name: 'unit', label: 'الوحدة', type: 'select', options: UNITS, value: 'month' },
];

function durationProblem(v: Record<string, string>): string | null {
  const n = Number(v.amount);
  if (!/^\d+$/.test(v.amount) || n < 1) return 'أدخل المدة رقمًا صحيحًا أكبر من صفر';
  if (n > MAX[v.unit]) return `أقصى مدة ${MAX[v.unit]} ${UNITS.find((u) => u.value === v.unit)?.label}`;
  return null;
}

/**
 * The platform admin puts a company on a plan by hand, with the time it has left from today (it replaces what was
 * left, it does not add to it). Given `companies`, the admin first picks the company.
 */
export function AssignPlanButton({
  companyId,
  companyName,
  companies,
  planOptions,
  currentPlanId,
  label = 'تعيين باقة',
}: {
  companyId?: string;
  companyName?: string;
  companies?: { value: string; label: string }[];
  planOptions: PlanOption[];
  currentPlanId?: string;
  label?: string;
}) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  async function assign() {
    const picking = !companyId;
    const offered = planOptions.filter((p) => !p.companyId || !companyId || p.companyId === companyId);
    await openDialog({
      title: companyName ? `تعيين باقة لـ ${companyName}` : 'تعيين باقة لشركة',
      sub: 'تبدأ الباقة من اليوم وتستمر المدة التي تحددها، وتحل محل المدة المتبقية من الباقة السابقة ولا تُضاف إليها. لإضافة مدة إلى الباقة الحالية استخدم «تمديد الباقة».',
      confirmLabel: 'تعيين الباقة',
      fields: [
        ...(picking ? [{ name: 'company_id', label: 'الشركة', type: 'select' as const, options: companies ?? [], value: companies?.[0]?.value }] : []),
        { name: 'plan_price_id', label: 'الباقة', type: 'select', options: offered, value: currentPlanId && offered.some((p) => p.value === currentPlanId) ? currentPlanId : offered[0]?.value },
        ...durationFields('المدة المتبقية'),
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea', placeholder: 'سبب التعيين، للسجل' },
      ],
      validate: (v) => {
        if (picking && !v.company_id) return 'اختر الشركة';
        if (!v.plan_price_id) return 'اختر الباقة';
        const own = planOptions.find((p) => p.value === v.plan_price_id)?.companyId;
        if (own && own !== (companyId ?? v.company_id)) return 'هذه الباقة مخصصة لشركة أخرى';
        return durationProblem(v);
      },
      submit: async (v) => {
        const id = companyId ?? v.company_id;
        try {
          await apiRequest(`/subscriptions/company/${encodeURIComponent(id)}/assign`, {
            method: 'POST',
            body: { plan_price_id: v.plan_price_id, amount: Number(v.amount), unit: v.unit, ...(v.note && { note: v.note }) },
          });
        } catch (e) {
          throw new Error(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
        }
        toast(`عُيِّنت الباقة لـ ${companyName ?? companies?.find((c) => c.value === id)?.label ?? 'الشركة'}`, 'good');
        router.refresh();
      },
    });
  }

  return (
    <>
      <button type="button" className={companyId ? undefined : 'primary'} onClick={assign}>
        {label}
      </button>
      {dialog}
      {toasts}
    </>
  );
}

/**
 * «تمديد الباقة»: the platform admin gives a company more time by hand, for any duration (up to 10 years): a running
 * subscription is extended from its end, a lapsed one restarts today, and a company with no subscription starts on a
 * chosen plan.
 */
export function CompanyExtendSubscription({
  companyId,
  companyName,
  hasSubscription,
  openEnded,
  planOptions,
}: {
  companyId: string;
  companyName: string;
  hasSubscription: boolean;
  /** An active subscription with no end date (the founding company's): there is nothing to extend. */
  openEnded: boolean;
  planOptions: PlanOption[];
}) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  async function extend() {
    const needsPlan = !hasSubscription;
    const offered = planOptions.filter((p) => !p.companyId || p.companyId === companyId);
    await openDialog({
      title: `تمديد باقة ${companyName}`,
      sub: hasSubscription
        ? 'إذا كانت الباقة سارية تُضاف المدة إلى نهايتها، وإذا كانت منتهية أو ملغاة فتبدأ من اليوم.'
        : 'ليس للشركة اشتراك. اختر الباقة والمدة، وتبدأ من اليوم.',
      confirmLabel: 'تمديد الباقة',
      fields: [
        ...durationFields('المدة المضافة'),
        ...(needsPlan ? [{ name: 'plan_price_id', label: 'الباقة', type: 'select' as const, options: offered, value: offered[0]?.value }] : []),
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' as const, placeholder: 'سبب التمديد، للسجل' },
      ],
      validate: (v) => {
        if (needsPlan && !v.plan_price_id) return 'اختر الباقة';
        return durationProblem(v);
      },
      submit: async (v) => {
        try {
          await apiRequest(`/subscriptions/company/${encodeURIComponent(companyId)}/extend`, {
            method: 'POST',
            body: { amount: Number(v.amount), unit: v.unit, ...(needsPlan && { plan_price_id: v.plan_price_id }), ...(v.note && { note: v.note }) },
          });
        } catch (e) {
          throw new Error(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
        }
        toast(`مُدِّدت باقة ${companyName}`, 'good');
        router.refresh();
      },
    });
  }

  if (openEnded) return <span className="cell-sub">اشتراكها مفتوح بلا تاريخ انتهاء، فلا حاجة إلى التمديد</span>;
  return (
    <>
      <button type="button" className="primary" onClick={extend}>
        تمديد الباقة
      </button>
      {dialog}
      {toasts}
    </>
  );
}

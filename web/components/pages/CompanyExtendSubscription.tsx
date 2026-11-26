'use client';

import { useRouter } from 'next/navigation';
import { ApiError, apiRequest } from '../../lib/http';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const UNITS = [
  { value: 'day', label: 'يوم' },
  { value: 'month', label: 'شهر' },
  { value: 'year', label: 'سنة' },
];
const MAX: Record<string, number> = { day: 3650, month: 120, year: 10 };

/**
 * The platform admin gives a company more time by hand, for any duration (up to 10 years): a running subscription is
 * extended from its end, a lapsed one restarts today, and a company with no subscription starts on a chosen plan.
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
  planOptions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  async function extend() {
    const needsPlan = !hasSubscription;
    await openDialog({
      title: `مد اشتراك ${companyName}`,
      sub: hasSubscription
        ? 'إذا كان الاشتراك فعّالًا تُضاف المدة إلى نهايته. وإذا كان منتهيًا أو ملغيًا فيبدأ من اليوم.'
        : 'الشركة ليس لها اشتراك. اختر الباقة والمدة وسيبدأ من اليوم.',
      confirmLabel: 'مد الاشتراك',
      fields: [
        { name: 'amount', label: 'المدة', type: 'tel', kind: 'number', required: true, placeholder: 'مثلًا 30', autoComplete: 'off' },
        { name: 'unit', label: 'الوحدة', type: 'select', options: UNITS, value: 'day' },
        ...(needsPlan ? [{ name: 'plan_price_id', label: 'الباقة', type: 'select' as const, options: planOptions, value: planOptions[0]?.value }] : []),
        { name: 'note', label: 'ملاحظة (اختياري)', type: 'textarea' as const, placeholder: 'سبب التمديد، للسجل' },
      ],
      validate: (v) => {
        const n = Number(v.amount);
        if (!/^\d+$/.test(v.amount) || n < 1) return 'أدخل المدة رقمًا صحيحًا أكبر من صفر';
        if (n > MAX[v.unit]) return `أقصى مدة ${MAX[v.unit]} ${UNITS.find((u) => u.value === v.unit)?.label}`;
        if (needsPlan && !v.plan_price_id) return 'اختر الباقة';
        return null;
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
        toast(`اتمد اشتراك ${companyName}`, 'good');
        router.refresh();
      },
    });
  }

  if (openEnded) return <span className="cell-sub">اشتراكها مفتوح، لا يوجد داعي للتمديد</span>;
  return (
    <>
      <button type="button" className="primary" onClick={extend}>
        مد الاشتراك
      </button>
      {dialog}
      {toasts}
    </>
  );
}

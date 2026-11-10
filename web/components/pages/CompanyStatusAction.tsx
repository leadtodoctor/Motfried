'use client';

import { useRouter } from 'next/navigation';
import { ApiError, apiRequest } from '../../lib/http';
import type { CompanyStatus } from '../../lib/platform';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

/** Suspends a company (every member stops at once, paid or not) or brings it back; the page then reloads. */
export function CompanyStatusAction({ id, name, status }: { id: string; name: string; status: CompanyStatus }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { confirmDialog, dialog } = useDialogs();
  const suspend = status !== 'suspended';

  async function run() {
    const ok = await confirmDialog(suspend ? `إيقاف ${name}` : `تفعيل ${name}`, {
      sub: suspend
        ? 'سيتوقف عمل جميع موظفي الشركة فورًا حتى لو كان الاشتراك مدفوعًا. تبقى بياناتهم محفوظة ويمكنك إعادتها في أي وقت.'
        : 'الشركة ستعود تشتغل حسب اشتراكها.',
      confirmLabel: suspend ? 'أوقف' : 'فعّل',
      danger: suspend,
    });
    if (!ok) return;
    try {
      await apiRequest(`/companies/${id}`, { method: 'PATCH', body: { status: suspend ? 'suspended' : 'active' } });
      toast(suspend ? `أُوقفت ${name}` : `فُعِّلت ${name}`, 'good');
      router.refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  return (
    <>
      <button type="button" className={suspend ? 'danger' : 'primary'} onClick={run}>
        {suspend ? 'أوقف الشركة' : 'فعّل الشركة'}
      </button>
      {dialog}
      {toasts}
    </>
  );
}

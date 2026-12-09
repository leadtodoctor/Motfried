'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { viewBase } from '../../lib/view';
import type { Service } from '../../lib/types';
import { useDialogs } from '../ui/useDialogs';
import { memberChanges, memberCheck, memberFields, type EditableUser } from '../../lib/member-edit';
import { useToasts } from '../ui/useToasts';

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');

/** Opens the company's own dashboard for the platform admin, read-only ("منظور الشركة"), at its own address. */
export function ViewAsLink({ id }: { id: string }) {
  return (
    <Link className="btn primary" href={viewBase(id)}>
      منظور الشركة (عرض فقط)
    </Link>
  );
}

/** Edit the company's own details by hand (any field the platform may change). */
export function EditCompanyButton({ id, name, address, phone_whatsapp, phone_telephone }: { id: string; name: string; address: string | null; phone_whatsapp: string | null; phone_telephone: string | null }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  async function edit() {
    await openDialog({
      title: `تعديل ${name}`,
      confirmLabel: 'حفظ',
      fields: [
        { name: 'name', label: 'اسم الشركة', required: true, value: name },
        { name: 'address', label: 'العنوان', value: address ?? '' },
        { name: 'phone_whatsapp', label: 'واتساب', type: 'tel', value: phone_whatsapp ?? '' },
        { name: 'phone_telephone', label: 'هاتف أرضي', type: 'tel', kind: 'landline', value: phone_telephone ?? '' },
      ],
      validate: (v) => (v.name.trim().length < 2 ? 'أدخل اسم الشركة' : null),
      submit: async (v) => {
        try {
          await apiRequest(`/companies/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name: v.name.trim(), address: v.address.trim(), phone_whatsapp: v.phone_whatsapp.trim(), phone_telephone: v.phone_telephone.trim() } });
        } catch (e) {
          throw new Error(message(e));
        }
        toast('حُفظ التعديل', 'good');
        router.refresh();
      },
    });
  }
  return (
    <>
      <button type="button" onClick={edit}>تعديل بيانات الشركة</button>
      {dialog}
      {toasts}
    </>
  );
}

/** Deletes the company and everything that belongs to it, after its name is typed back. Permanent. */
export function DeleteCompanyButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  async function remove() {
    await openDialog({
      title: `مسح ${name} نهائيًا`,
      sub: 'ستُحذف الشركة نهائيًا مع حساب الـ CRM Admin وحسابات كل الموظفين، والعملاء والحجوزات والخدمات والاشتراك، ولا يمكن استرجاع شيء منها. اكتب اسم الشركة للتأكيد.',
      confirmLabel: 'امسح الشركة',
      danger: true,
      fields: [{ name: 'confirm', label: 'اسم الشركة', required: true, placeholder: name, autoComplete: 'off' }],
      validate: (v) => (v.confirm.trim() === name.trim() ? null : 'الاسم غير مطابق'),
      submit: async () => {
        try {
          await apiRequest(`/platform-admin/companies/${encodeURIComponent(id)}`, { method: 'DELETE' });
        } catch (e) {
          throw new Error(message(e));
        }
        toast(`حُذفت ${name}`, 'good');
        router.replace('/platform/companies');
        router.refresh();
      },
    });
  }
  return (
    <>
      <button type="button" className="danger" onClick={remove}>مسح الشركة نهائيًا</button>
      {dialog}
      {toasts}
    </>
  );
}

/** Removes one subscription row (the company then has none, or its older one decides). */
export function DeleteSubscriptionButton({ id }: { id: string }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { confirmDialog, dialog } = useDialogs();
  async function remove() {
    if (!(await confirmDialog('مسح الاشتراك', { sub: 'سيُحذف هذا الاشتراك من السجل، وتُحدَّد حالة الشركة من الاشتراكات المتبقية.', confirmLabel: 'حذف', danger: true }))) return;
    try {
      await apiRequest(`/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast('حُذف الاشتراك', 'good');
      router.refresh();
    } catch (e) {
      toast(message(e), 'bad');
    }
  }
  return (
    <>
      <button type="button" className="danger" onClick={remove}>مسح</button>
      {dialog}
      {toasts}
    </>
  );
}

/** The platform admin edits any detail of a company's employee: name, phones, email and a new password. */
export function EditMemberButton({ userId, user, isSetter }: { userId: string; user: EditableUser; isSetter: boolean }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  async function edit() {
    await openDialog({
      title: `تعديل بيانات ${user.name}`,
      confirmLabel: 'حفظ',
      fields: memberFields(user, isSetter),
      validate: memberCheck,
      submit: async (v) => {
        const body = memberChanges(user, v);
        if (Object.keys(body).length) await apiRequest(`/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body });
        toast(`حُفظت بيانات ${v.name.trim() || user.name}`, 'good');
        router.refresh();
      },
    });
  }
  return (
    <>
      <button type="button" onClick={edit}>تعديل</button>
      {dialog}
      {toasts}
    </>
  );
}

interface DeletePreview {
  allowed: boolean;
  reason: string | null;
  successor: { id: string; name: string; same_role: boolean } | null;
  leads: number;
}

/**
 * Deletes a stopped employee for good. The window first says what happens: their leads and work history move to
 * the oldest account of the same role (or the CRM Admin), or why they can't be deleted yet.
 */
export function DeleteMemberButton({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    let p: DeletePreview;
    try {
      p = await apiRequest<DeletePreview>(`/platform-admin/users/${encodeURIComponent(userId)}/delete-preview`);
    } catch (e) {
      setBusy(false);
      toast(message(e), 'bad');
      return;
    }
    setBusy(false);
    if (!p.allowed) {
      await openDialog({ title: `لا يمكن مسح ${name} الآن`, sub: p.reason ?? '', confirmLabel: 'حسنًا', cancelLabel: 'إغلاق', danger: false });
      return;
    }
    const to = p.successor
      ? `${p.leads ? `${p.leads} ليد` : 'الليدز'} وسجل عمله (المكالمات والحجوزات) ستنتقل إلى «${p.successor.name}»${p.successor.same_role ? '، أقدم حساب بنفس الدور في الشركة.' : '، الـ CRM Admin، لعدم وجود حساب آخر نشط بنفس الدور.'}`
      : 'لا توجد ليدز أو بيانات تنتقل.';
    await openDialog({
      title: `مسح ${name} نهائيًا`,
      sub: `سيُحذف حساب الموظف نهائيًا ولا يمكن استرجاعه.\n${to}`,
      confirmLabel: 'امسح الموظف',
      danger: true,
      submit: async () => {
        let res: { message: string };
        try {
          res = await apiRequest<{ message: string }>(`/platform-admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
        } catch (e) {
          throw new Error(message(e));
        }
        toast(res.message || `حُذف ${name}`, 'good');
        router.refresh();
      },
    });
  }
  return (
    <>
      <button type="button" className="danger" disabled={busy} onClick={remove}>مسح</button>
      {dialog}
      {toasts}
    </>
  );
}

/** The company's services, edited by the platform admin: add, rename, switch off, delete. */
export function CompanyServicesEditor({ companyId, initial }: { companyId: string; initial: Service[] }) {
  const [services, setServices] = useState(initial);
  const [busy, setBusy] = useState(false);
  const { toast, toasts } = useToasts();
  const { promptDialog, confirmDialog, dialog } = useDialogs();
  const q = `?company_id=${encodeURIComponent(companyId)}`;
  const reload = async () => setServices(await apiRequest<Service[]>(`/services${q}`));

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      toast(message(e), 'bad');
    }
    setBusy(false);
  }
  const add = async () => {
    const name = await promptDialog('خدمة جديدة', { label: 'الاسم' });
    if (name?.trim()) await run(() => apiRequest('/services', { method: 'POST', body: { name: name.trim(), company_id: companyId } }).then(() => undefined));
  };
  const rename = async (s: Service) => {
    const name = await promptDialog('تعديل الاسم', { label: 'الاسم', value: s.name });
    if (name?.trim() && name.trim() !== s.name) await run(() => apiRequest(`/services/${s.id}`, { method: 'PATCH', body: { name: name.trim() } }).then(() => undefined));
  };
  const toggle = (s: Service) => run(() => apiRequest(`/services/${s.id}`, { method: 'PATCH', body: { active: !s.active } }).then(() => undefined));
  const remove = async (s: Service) => {
    if (await confirmDialog(`مسح ${s.name}`, { sub: 'لا يمكن حذف خدمة مستخدمة في ليدز أو حجوزات، ويمكنك إيقافها بدلًا من ذلك.', confirmLabel: 'حذف', danger: true })) {
      await run(() => apiRequest(`/services/${s.id}`, { method: 'DELETE' }).then(() => undefined));
    }
  };

  return (
    <section>
      <div className="section-head">
        <h3>الخدمات ({services.length})</h3>
        <button type="button" className="primary" disabled={busy} onClick={add}>+ خدمة</button>
      </div>
      <div className="card svc-list">
        {services.length === 0 && <div className="empty-row">لا يوجد خدمات</div>}
        {services.map((s) => (
          <div key={s.id} className={s.active ? 'svc-row' : 'svc-row off'}>
            <div className="svc-name"><span title={s.name}>{s.name}</span></div>
            <span className="badge svc-state">{s.active ? 'فعّالة' : 'متوقفة'}</span>
            <div className="svc-actions">
              <button type="button" disabled={busy} onClick={() => rename(s)}>تعديل الاسم</button>
              <button type="button" disabled={busy} onClick={() => toggle(s)}>{s.active ? 'إيقاف' : 'تفعيل'}</button>
              <button type="button" className="danger" disabled={busy} onClick={() => remove(s)}>مسح</button>
            </div>
          </div>
        ))}
      </div>
      {dialog}
      {toasts}
    </section>
  );
}

'use client';

import { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { withoutAl, type Terms } from '../../lib/terms';
import { lastSeenText, type Membership } from '../../lib/types';
import { memberChanges, memberCheck, memberFields } from '../../lib/member-edit';
import { passwordError } from '../../lib/validate';
import { useDialogs, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { guideSignal } from '../../lib/guide-signal';

/**
 * The original's role labels; its super admin is the company owner here. Sales and team lead use the company's
 * own words (a kitchen company may call its reps something else). A custom role shows its key.
 */
export const roleLabels = (t: Terms): Record<string, string> => ({
  owner: 'CRM Admin',
  // retired roles (accounts moved to CRM Admin); kept so an old row still reads
  admin: 'مسؤول (ملغى)',
  team_lead: `${t.team_lead} (ملغي)`,
  sales: 'Call Center',
  media_buyer: 'Media Buyer',
});

const STOPPED_BADGE = { background: 'var(--surface-3)', color: 'var(--text-secondary)' };
const UNRESTRICTED_BADGE = { background: 'var(--warning-soft)', color: 'var(--warning)' };

/** An account that can sign in: the user and their place in the company are both live. */
export const isActive = (m: Membership) => m.status === 'active' && (m.user?.status === 'active' || m.user?.status === 'pending');

const byName = (a: Membership, b: Membership) => (a.user?.name ?? '').localeCompare(b.user?.name ?? '', 'ar');

/**
 * The original's accounts page (loadAccounts, loadStaff, addRep, addUser, deleteUser, reactivateUser in app.js) on
 * /api/company-memberships and /api/users. The original's password reset, "بدون قيود" switch, team move, app
 * version and last-seen columns wait for their endpoints and are not shown.
 */
/** «آخر ظهور»: how long ago, and from the app or the website; red after two days away. */
function LastSeen({ m }: { m: Membership }) {
  const stale = !m.last_seen_at || Date.now() - new Date(m.last_seen_at).getTime() > 2 * 86400000;
  return (
    <span style={{ color: stale ? 'var(--critical)' : undefined }}>
      {lastSeenText(m.last_seen_at)}
      {m.last_seen_at && m.last_seen_via && <span style={{ color: 'var(--text-muted)' }}>{m.last_seen_via === 'app' ? ' · التطبيق' : ' · الموقع'}</span>}
    </span>
  );
}

export function AccountsView({
  terms,
  initial,
  currentUserId,
  canAddSales,
  canAdmin,
  canWrite,
  customRoles = [],
}: {
  terms: Terms;
  initial: Membership[];
  currentUserId: string;
  canAddSales: boolean;
  /** accounts.admin: the original's super-admin section (every account, other roles, deactivation). */
  canAdmin: boolean;
  canWrite: boolean;
  /** The company's own roles (from /api/roles, when the viewer may see them), offered beside the system ones. */
  customRoles?: { key: string; name: string }[];
}) {
  const [members, setMembers] = useState(initial);
  const labels = roleLabels(terms);
  const roleLabel = (role: string) => labels[role] ?? customRoles.find((r) => r.key === role)?.name ?? role;
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  const reload = async () => setMembers(await apiRequest<Membership[]>('/company-memberships'));

  const withUser = members.filter((m) => m.user).sort(byName);
  const reps = withUser.filter((m) => m.role === 'sales' && isActive(m));

  async function attempt(run: () => Promise<void>) {
    try {
      await run();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  const passwordCheck = (v: DialogValues) => passwordError(v.password, { required: true, phone: v.phone });

  /** Both forms create the account and its membership in one request (POST /api/users). */
  const create = (v: DialogValues, role: string) =>
    apiRequest('/users', { method: 'POST', body: { name: v.name, phone: v.phone, email: v.email, password: v.password, role } });

  async function addRep() {
    await openDialog({
      title: `${terms.rep} جديد`,
      confirmLabel: 'إنشاء',
      fields: [
        { name: 'name', label: 'الاسم', required: true },
        { name: 'phone', label: 'رقم الهاتف', type: 'tel', required: true, placeholder: '01xxxxxxxxx' },
        { name: 'email', label: 'البريد الإلكتروني', type: 'email', required: true, autoComplete: 'off' },
        { name: 'password', label: 'كلمة المرور', type: 'password', required: true, autoComplete: 'new-password' },
      ],
      validate: passwordCheck,
      submit: async (v) => {
        const made = await create(v, 'sales');
        guideSignal('setter-created');
        toast(`أُضيف ${v.name}`, 'good');
        await reload();
        // the account exists with an email: offer to send the app there straight away
        const id = (made as { id?: string } | null)?.id;
        if (id && (await confirmDialog(`إرسال التطبيق لـ${v.name}؟`, { sub: `يصله رابط تحميل التطبيق على ${v.email}، يفتحه من موبايله ويضغط «تحميل التطبيق».`, confirmLabel: 'أرسل التطبيق' }))) {
          await attempt(() => mailApp(id, v.name));
        }
      },
    });
  }

  const [sending, setSending] = useState<string | null>(null);

  async function mailApp(userId: string, name: string) {
    setSending(userId);
    try {
      const r = await apiRequest<{ email: string; versionName: string }>(`/users/${userId}/send-app`, { method: 'POST' });
      toast(`أُرسل التطبيق (الإصدار ${r.versionName}) إلى ${r.email}`, 'good');
      guideSignal('app-sent');
    } finally {
      setSending(null);
    }
  }

  /** «إرسال التطبيق»: the Setter gets the app's download link by email instead of by hand. */
  async function sendApp(m: Membership) {
    const name = m.user!.name;
    if (!m.user!.email) return toast(`لا يوجد بريد إلكتروني لـ${name}؛ أضفه من «تعديل» أولًا`, 'warning');
    const ok = await confirmDialog(`إرسال التطبيق لـ${name}`, {
      sub: `يصله رابط تحميل أحدث نسخة من التطبيق على ${m.user!.email}. يفتح الرسالة من موبايل Android ويضغط «تحميل التطبيق»، ثم يدخل برقم موبايله وكلمة السر.`,
      confirmLabel: 'أرسل التطبيق',
    });
    if (!ok) return;
    await attempt(() => mailApp(m.user_id, name));
  }

  async function addUser() {
    await openDialog({
      title: 'حساب جديد',
      confirmLabel: 'إنشاء',
      fields: [
        { name: 'name', label: 'اسم الموظف', required: true },
        {
          name: 'role',
          label: 'الصلاحية',
          type: 'select',
          value: 'sales',
          options: [
            { value: 'sales', label: terms.rep },
            { value: 'media_buyer', label: 'Media Buyer (حساب واحد للشركة)' },
          ],
        },
        { name: 'phone', label: 'رقم الهاتف (مطلوب للـ Call Center)', type: 'tel', placeholder: '01xxxxxxxxx' },
        { name: 'email', label: 'البريد الإلكتروني', type: 'email', required: true, autoComplete: 'off' },
        { name: 'password', label: 'كلمة المرور', type: 'password', required: true, autoComplete: 'new-password' },
      ],
      validate: (v) => (v.role === 'sales' && !v.phone.trim() ? `رقم الهاتف مطلوب لحساب ${terms.rep}` : passwordCheck(v)),
      submit: async (v) => {
        const made = await create({ ...v, phone: v.phone.trim() || undefined } as DialogValues, v.role);
        if (v.role === 'sales') guideSignal('setter-created');
        toast(`أُنشئ حساب ${v.name} بصلاحية ${roleLabel(v.role)}`, 'good');
        await reload();
        // a new Setter: offer to email the app straight away
        const id = (made as { id?: string } | null)?.id;
        if (v.role === 'sales' && id && v.email && (await confirmDialog(`إرسال التطبيق لـ${v.name}؟`, { sub: `يصله رابط تحميل التطبيق على ${v.email}، يفتحه من موبايله ويضغط «تحميل التطبيق».`, confirmLabel: 'أرسل التطبيق' }))) {
          await attempt(() => mailApp(id, v.name));
        }
      },
    });
  }

  /** Unties a Setter's app account from its phone: it may sign in on another phone, and the current session ends. */
  async function untiePhone(m: Membership) {
    const name = m.user!.name;
    const ok = await confirmDialog(`إلغاء ربط هاتف ${name}`, {
      sub: `سيخرج ${name} من التطبيق على ${m.user!.mobile_device_name || 'هاتفه الحالي'}، ويستطيع الدخول بعدها من هاتف آخر. استخدمه عند تغيير الهاتف أو فقده.`,
      confirmLabel: 'ألغِ الربط',
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/users/${m.user_id}/mobile-device/reset`, { method: 'POST' });
      toast(`أُلغي ربط هاتف ${name}، ويمكنه الدخول من هاتف آخر الآن.`, 'good');
      await reload();
    });
  }

  /** The original's "حذف": the account stops and cannot sign in, and stays listed so it can come back. */
  async function deactivate(m: Membership) {
    const name = m.user!.name;
    const ok = await confirmDialog(`حذف ${name} (${roleLabel(m.role)})`, {
      sub: 'سيُوقف الحساب ولن يتمكن صاحبه من الدخول، ويمكنك إعادة تفعيله لاحقًا.',
      confirmLabel: 'احذف',
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/users/${m.user_id}/status`, { method: 'PATCH', body: { status: 'inactive' } });
      toast(`حُذف ${name}.`, 'good');
      await reload();
    });
  }

  /**
   * Edits everything about an employee in one form: name, phone, WhatsApp, email, a new password and the role
   * (PATCH /users/:id, then PATCH /company-memberships/:id for the role). The CRM Admin's own role stays as it is.
   */
  async function editAccount(m: Membership) {
    const u = m.user!;
    const roleOptions = [
      { value: 'sales', label: labels.sales },
      { value: 'media_buyer', label: labels.media_buyer },
      ...customRoles.map((r) => ({ value: r.key, label: r.name })),
    ];
    const withRole = m.role !== 'owner' && m.user_id !== currentUserId;
    await openDialog({
      title: `تعديل بيانات ${u.name}`,
      sub: 'غيّر أي بيان من بيانات الموظف. لتغيير كلمة المرور اكتب كلمة المرور الحالية ثم الجديدة، وتُطبَّق الجديدة من أول دخول بعد الحفظ.',
      confirmLabel: 'حفظ',
      fields: [
        ...memberFields(u, m.role === 'sales', true),
        ...(withRole ? [{ name: 'role', label: 'الدور', type: 'select' as const, value: m.role, options: roleOptions }] : []),
      ],
      validate: memberCheck,
      submit: async (v) => {
        const body = memberChanges(u, v);
        if (Object.keys(body).length) await apiRequest(`/users/${m.user_id}`, { method: 'PATCH', body });
        if (withRole && v.role && v.role !== m.role) await apiRequest(`/company-memberships/${m.id}`, { method: 'PATCH', body: { role: v.role } });
        toast(`حُفظت بيانات ${v.name.trim() || u.name}`, 'good');
        await reload();
      },
    });
  }

  async function reactivate(m: Membership) {
    const name = m.user!.name;
    const ok = await confirmDialog(`تفعيل ${name} مجددًا`, {
      sub: 'سيتمكّن الحساب من الدخول مجددًا بكلمة السر القديمة نفسها. غيّرها بعد ذلك إذا كانت قد وُزِّعت.',
      confirmLabel: 'فعّل',
      danger: false,
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/users/${m.user_id}/status`, { method: 'PATCH', body: { status: 'active' } });
      toast(`فُعِّل ${name} مجددًا`, 'good');
      await reload();
    });
  }

  return (
    <>
      {/* The CRM Admin adds and edits every account, Setters included, in the list below; this short list is for
          whoever manages accounts without being the admin. */}
      {!canAdmin && (
      <section id="accounts-section">
        <h3>حسابات {terms.reps}</h3>
        {canAddSales && (
          <div className="toolbar" style={{ marginBottom: 12 }}>
            <button type="button" className="primary" id="add-rep-btn" onClick={addRep}>
              + {terms.rep} جديد
            </button>
          </div>
        )}
        <div className="table-wrap">
          <table id="accounts-table">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الهاتف</th>
                <th>الهاتف المرتبط بالتطبيق</th>
                <th>آخر ظهور</th>
                {canAddSales && <th />}
              </tr>
            </thead>
            <tbody id="accounts-tbody">
              {reps.length === 0 ? (
                <tr>
                  <td colSpan={canAddSales ? 5 : 4} className="empty-row">
                    لا يوجد حسابات {withoutAl(terms.reps)} بعد
                  </td>
                </tr>
              ) : (
                reps.map((m) => (
                  <tr key={m.id}>
                    <td>{m.user!.name}</td>
                    <td>{m.user!.phone ? <span dir="ltr">{m.user!.phone}</span> : '—'}</td>
                    <td>
                      {m.user!.mobile_device_id ? (
                        <span title={m.user!.mobile_device_bound_at ? `منذ ${new Date(m.user!.mobile_device_bound_at).toLocaleDateString('ar-EG-u-nu-latn')}` : undefined}>
                          {m.user!.mobile_device_name || 'هاتف مسجّل'}
                        </span>
                      ) : (
                        <span className="muted">لم يدخل بعد</span>
                      )}
                    </td>
                    <td className="nowrap" title={m.last_seen_at ? new Date(m.last_seen_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo' }) : undefined}>
                      <LastSeen m={m} />
                    </td>
                    {canAddSales && (
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => editAccount(m)}>
                          تعديل
                        </button>
                        <button type="button" data-guide="send-app" onClick={() => sendApp(m)} disabled={sending === m.user_id} title={m.user!.email ? `يُرسل رابط التحميل إلى ${m.user!.email}` : 'أضف بريدًا إلكترونيًا أولًا'}>
                          <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16 }}>
                            send_to_mobile
                          </span>
                          {sending === m.user_id ? 'جارٍ الإرسال…' : 'إرسال التطبيق'}
                        </button>
                        {m.user!.mobile_device_id && (
                          <button type="button" onClick={() => untiePhone(m)}>
                            إلغاء ربط الهاتف
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {canAdmin && (
        <section id="staff-section" style={{ marginTop: 0 }}>
          <h3>الحسابات والصلاحيات</h3>
          {canWrite && (
            <div className="toolbar" style={{ marginBottom: 12 }}>
              <button type="button" className="primary" id="add-user-btn" onClick={addUser}>
                + حساب جديد
              </button>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>المشرف العام وحده يستطيع إضافة الحسابات أو حذفها</span>
            </div>
          )}
          <div className="table-wrap">
            <table id="staff-table">
              <thead>
                <tr>
                  <th>الاسم</th>
                  <th>الهاتف</th>
                  <th>الصلاحية</th>
                    <th></th>
                </tr>
              </thead>
              <tbody id="staff-tbody">
                {withUser.map((m) => {
                  const active = isActive(m);
                  return (
                    <tr key={m.id} className={active ? undefined : 'inactive-row'}>
                      <td>
                        {m.user!.name}
                        {!active && (
                          <>
                            {' '}
                            <span className="badge" style={STOPPED_BADGE}>
                              متوقف
                            </span>
                          </>
                        )}
                        {m.unrestricted && (
                          <>
                            {' '}
                            <span className="badge" style={UNRESTRICTED_BADGE} title="يسحب العملاء المحتملين في أي وقت ودون قيود الفريق">
                              بدون قيود
                            </span>
                          </>
                        )}
                        {/* the phone a Setter's app account is tied to (one phone per account) */}
                        {m.role === 'sales' && (
                          <div className="cell-sub" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                            {m.user!.mobile_device_id
                              ? `مرتبط بـ ${m.user!.mobile_device_name || 'هاتف'}${m.user!.mobile_device_bound_at ? ` منذ ${new Date(m.user!.mobile_device_bound_at).toLocaleDateString('ar-EG-u-nu-latn')}` : ''}`
                              : 'لم يدخل التطبيق بعد'}
                          </div>
                        )}
                        <div className="cell-sub" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          آخر ظهور: <LastSeen m={m} />
                        </div>
                      </td>
                      <td>{m.user!.phone ? <span dir="ltr">{m.user!.phone}</span> : '—'}</td>
                      <td>{roleLabel(m.role)}</td>
                      <td>
                        {canWrite &&
                          (!active ? (
                            <button type="button" onClick={() => reactivate(m)}>
                              إعادة التفعيل
                            </button>
                          ) : (
                            m.user_id !== currentUserId && (
                              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                                <button type="button" onClick={() => editAccount(m)}>
                                  تعديل
                                </button>
                                {m.role === 'sales' && (
                                  <button
                                    type="button"
                                    data-guide="send-app"
                                    onClick={() => sendApp(m)}
                                    disabled={sending === m.user_id}
                                    title={m.user!.email ? `يُرسل رابط تحميل التطبيق إلى ${m.user!.email}` : 'أضف بريدًا إلكترونيًا أولًا'}
                                  >
                                    <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16 }}>
                                      send_to_mobile
                                    </span>
                                    {sending === m.user_id ? 'جارٍ الإرسال…' : 'إرسال التطبيق'}
                                  </button>
                                )}
                                {m.role === 'sales' && m.user!.mobile_device_id && (
                                  <button type="button" onClick={() => untiePhone(m)} title="يخرج من التطبيق على هاتفه الحالي، ويستطيع الدخول من هاتف آخر">
                                    <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16 }}>
                                      phonelink_erase
                                    </span>
                                    إلغاء ربط الهاتف
                                  </button>
                                )}
                                <button type="button" style={{ color: 'var(--critical)' }} onClick={() => deactivate(m)}>
                                  حذف
                                </button>
                              </span>
                            )
                          ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {dialog}
      {toasts}
    </>
  );
}

'use client';

import { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { withoutAl, type Terms } from '../../lib/terms';
import type { Membership, Team } from '../../lib/types';
import { useDialogs, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

/**
 * The original's role labels; its super admin is the company owner here. Sales and team lead use the company's
 * own words (a kitchen company may call its reps something else). A custom role shows its key.
 */
export const roleLabels = (t: Terms): Record<string, string> => ({
  owner: 'سوبر أدمن',
  admin: 'أدمن',
  team_lead: t.team_lead,
  sales: t.rep,
});

const MIN_PASSWORD = 8;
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
export function AccountsView({
  terms,
  initial,
  teams,
  currentUserId,
  canAddSales,
  canAdmin,
  canWrite,
  customRoles = [],
}: {
  terms: Terms;
  initial: Membership[];
  teams: Team[];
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

  const teamCode = (id: number | null) => (id == null ? '—' : teams.find((t) => t.id === id)?.code ?? '—');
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

  const passwordCheck = (v: DialogValues) => (v.password.length < MIN_PASSWORD ? `كلمة المرور يجب أن تتكون من ${MIN_PASSWORD} أحرف على الأقل` : null);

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
        await create(v, 'sales');
        toast(`أُضيف ${v.name}`, 'good');
        await reload();
      },
    });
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
            { value: 'team_lead', label: terms.team_lead },
            { value: 'admin', label: 'أدمن' },
          ],
        },
        { name: 'phone', label: 'رقم الهاتف', type: 'tel', required: true, placeholder: '01xxxxxxxxx' },
        { name: 'email', label: 'البريد الإلكتروني', type: 'email', required: true, autoComplete: 'off' },
        { name: 'password', label: 'كلمة المرور', type: 'password', required: true, autoComplete: 'new-password' },
      ],
      validate: passwordCheck,
      submit: async (v) => {
        await create(v, v.role);
        toast(`أُنشئ حساب ${v.name} بصلاحية ${roleLabel(v.role)}`, 'good');
        await reload();
      },
    });
  }

  /** The original's "حذف": the account stops and cannot sign in, and stays listed so it can come back. */
  async function deactivate(m: Membership) {
    const name = m.user!.name;
    const ok = await confirmDialog(`حذف ${name} (${roleLabel(m.role)})`, {
      sub: 'يُوقَف الحساب ولا يستطيع صاحبه الدخول، ويبقى ظاهرًا هنا لتتمكّن من إعادة تفعيله عند الحاجة.',
      confirmLabel: 'احذف',
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/users/${m.user_id}/status`, { method: 'PATCH', body: { status: 'inactive' } });
      toast(`حُذف ${name}.`, 'good');
      await reload();
    });
  }

  /** Moves an account to another role (PATCH /company-memberships/:id); the owner role is the platform's to give. */
  async function changeRole(m: Membership) {
    const options = [
      { value: 'sales', label: labels.sales },
      { value: 'team_lead', label: labels.team_lead },
      { value: 'admin', label: labels.admin },
      ...customRoles.map((r) => ({ value: r.key, label: r.name })),
    ];
    await openDialog({
      title: `دور ${m.user!.name}`,
      sub: 'الدور يحدد ما يستطيع الموظف فعله. يُطبَّق التغيير منذ أول طلب يرسله بعد ذلك.',
      confirmLabel: 'حفظ',
      fields: [{ name: 'role', label: 'الدور', type: 'select', value: m.role, options }],
      submit: async (v) => {
        if (v.role === m.role) return;
        await apiRequest(`/company-memberships/${m.id}`, { method: 'PATCH', body: { role: v.role } });
        toast(`${m.user!.name} أصبح ${roleLabel(v.role)}`, 'good');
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
                <th>المجموعة</th>
              </tr>
            </thead>
            <tbody id="accounts-tbody">
              {reps.length === 0 ? (
                <tr>
                  <td colSpan={3} className="empty-row">
                    لا يوجد حسابات {withoutAl(terms.reps)} بعد
                  </td>
                </tr>
              ) : (
                reps.map((m) => (
                  <tr key={m.id}>
                    <td>{m.user!.name}</td>
                    <td>{m.user!.phone ? <span dir="ltr">{m.user!.phone}</span> : '—'}</td>
                    <td>{teamCode(m.team_id)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {canAdmin && (
        <section id="staff-section">
          <h3>إدارة الموظفين والصلاحيات</h3>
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
                  <th>المجموعة</th>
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
                              موقوف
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
                      </td>
                      <td>{m.user!.phone ? <span dir="ltr">{m.user!.phone}</span> : '—'}</td>
                      <td>{roleLabel(m.role)}</td>
                      <td>{teamCode(m.team_id)}</td>
                      <td>
                        {canWrite &&
                          (!active ? (
                            <button type="button" onClick={() => reactivate(m)}>
                              إعادة التفعيل
                            </button>
                          ) : (
                            m.user_id !== currentUserId && (
                              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                                {m.role !== 'owner' && (
                                  <button type="button" onClick={() => changeRole(m)}>
                                    الدور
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

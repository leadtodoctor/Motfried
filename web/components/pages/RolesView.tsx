'use client';

import { useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { canGrant, groupPermissions, OWNER_KEY, permissionLabel, roleHint, roleKeyFor, roleName, type PermissionDef, type RoleView } from '../../lib/roles';
import type { Terms } from '../../lib/terms';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const sameSet = (a: Set<string>, b: string[]) => a.size === b.length && b.every((p) => a.has(p));

/**
 * الأدوار والصلاحيات: a new SaaS page built from the dashboard's tokens. The list of roles beside the editor of
 * the selected one; nothing is saved until "حفظ", and leaving unsaved changes asks first.
 */
export function RolesView({
  terms,
  initialRoles,
  catalogue,
  held,
  canManage,
}: {
  terms: Terms;
  initialRoles: RoleView[];
  catalogue: PermissionDef[];
  /** The editor's own permissions: nobody grants what they do not hold (the API refuses it too). */
  held: string[];
  canManage: boolean;
}) {
  const [roles, setRoles] = useState(initialRoles);
  const [selected, setSelected] = useState(initialRoles.find((r) => r.key !== OWNER_KEY)?.key ?? initialRoles[0]?.key);
  const role = roles.find((r) => r.key === selected) ?? roles[0];
  const [draft, setDraft] = useState(() => new Set(role?.permissions ?? []));
  const [draftName, setDraftName] = useState(role?.name ?? '');
  const [busy, setBusy] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  const groups = useMemo(() => groupPermissions(catalogue), [catalogue]);
  const isOwner = role?.key === OWNER_KEY;
  const editable = canManage && !isOwner;
  const dirty = !!role && (!sameSet(draft, role.permissions) || (!role.is_system && draftName.trim() !== role.name));

  const load = (r: RoleView) => {
    setSelected(r.key);
    setDraft(new Set(r.permissions));
    setDraftName(r.name);
  };

  async function select(r: RoleView) {
    if (r.key === role?.key) return;
    if (dirty && !(await confirmDialog('التعديلات غير محفوظة', { sub: `إذا فتحت دورًا آخر فسيضيع ما غيّرته في "${roleName(role, terms)}".`, confirmLabel: 'تجاهل التعديلات وافتح' }))) return;
    load(r);
    // on a phone the editor sits under the list: bring it into view
    if (window.matchMedia('(max-width: 860px)').matches) editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function reload(keep?: string) {
    const next = await apiRequest<RoleView[]>('/roles');
    setRoles(next);
    const r = next.find((x) => x.key === (keep ?? selected)) ?? next[0];
    if (r) load(r);
  }

  async function attempt(run: () => Promise<void>) {
    setBusy(true);
    try {
      await run();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (key: string, on: boolean) =>
    setDraft((d) => {
      const n = new Set(d);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  const save = () =>
    attempt(async () => {
      if (!role.is_system && !draftName.trim()) throw new ApiError(400, 'اسم الدور مطلوب');
      await apiRequest(`/roles/${role.key}`, {
        method: 'PUT',
        body: { permissions: [...draft], ...(!role.is_system && { name: draftName.trim() }) },
      });
      toast(`حُفظت صلاحيات ${roleName({ ...role, name: draftName.trim() || role.name }, terms)}`, 'good');
      await reload(role.key);
    });

  async function resetOrDelete() {
    const name = roleName(role, terms);
    const ok = await confirmDialog(role.is_system ? `ترجيع ${name} للافتراضي` : `حذف دور ${name}`, {
      sub: role.is_system ? 'الصلاحيات ستعود كما كانت أول ما الشركة أُنشئت.' : 'الدور سيُحذف نهائي.',
      confirmLabel: role.is_system ? 'رجّع' : 'احذف',
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/roles/${role.key}`, { method: 'DELETE' });
      toast(role.is_system ? `${name} رجع للافتراضي` : `حُذف دور ${name}`, 'good');
      await reload(role.is_system ? role.key : undefined);
    });
  }

  async function addRole() {
    const options = [{ value: '', label: 'دون صلاحيات' }, ...roles.filter((r) => r.key !== OWNER_KEY).map((r) => ({ value: r.key, label: roleName(r, terms) }))];
    await openDialog({
      title: 'دور جديد',
      sub: 'أنشئ دور بصلاحيات مختلفة، وبعدها اختاره للموظفين من صفحة الحسابات.',
      confirmLabel: 'إنشاء',
      fields: [
        { name: 'name', label: 'اسم الدور', required: true, placeholder: 'مثلًا: مشرف الحجوزات' },
        { name: 'base', label: 'ابدأ بصلاحيات', type: 'select', options, value: 'sales', hint: 'يمكنك تعديلها بعد إنشاء الدور.' },
      ],
      validate: (v) => (v.name.length > 100 ? 'الاسم طويل، الحد الأقصى 100 حرف' : roles.some((r) => roleName(r, terms) === v.name) ? 'يوجد دور بالاسم نفسه' : null),
      submit: async (v) => {
        const base = roles.find((r) => r.key === v.base)?.permissions ?? [];
        const key = roleKeyFor(v.name, roles.map((r) => r.key));
        await apiRequest('/roles', { method: 'POST', body: { key, name: v.name, permissions: base.filter((p) => canGrant(p, held)) } });
        toast(`أُنشئ دور ${v.name}`, 'good');
        await reload(key);
      },
    });
  }

  if (!role) return <div className="empty"><strong>لا يوجد أدوار</strong>حدثت مشكلة في تحميل الأدوار.</div>;

  return (
    <div className="roles">
      <div className="section-head">
        <h3>الأدوار والصلاحيات</h3>
        {canManage && (
          <button type="button" className="primary" onClick={addRole}>
            + دور جديد
          </button>
        )}
      </div>
      <p className="hint">لكل موظف دور واحد، ويحدد الدور ما يستطيع فعله. اختر دورًا للاطلاع على صلاحياته{canManage ? ' أو تعديلها' : ''}.</p>

      <div className="roles-layout">
        <nav className="card roles-list" aria-label="الأدوار">
          {roles.map((r) => (
            <button key={r.key} type="button" className={`role-item${r.key === role.key ? ' selected' : ''}`} aria-pressed={r.key === role.key} onClick={() => select(r)}>
              <span className="role-item-name">{roleName(r, terms)}</span>
              <span className="role-item-meta">
                {r.member_count} موظف
                {r.customized && <span className="badge tone-brand">متعدّل</span>}
                {!r.is_system && <span className="badge tone-muted">دور خاص</span>}
              </span>
            </button>
          ))}
        </nav>

        <div className="card role-editor" ref={editorRef}>
          <div className="role-editor-head">
            {!role.is_system && editable ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="role-name">اسم الدور</label>
                <input id="role-name" type="text" maxLength={100} value={draftName} onChange={(e) => setDraftName(e.target.value)} />
              </div>
            ) : (
              <h4>{roleName(role, terms)}</h4>
            )}
            <p className="hint" style={{ margin: '6px 0 0' }}>
              {roleHint(role.key, terms) ?? 'دور خاص بشركتك.'} {role.member_count ? `لديه ${role.member_count} موظف.` : 'لا يوجد موظف لديه هذا الدور.'}
            </p>
          </div>

          {isOwner && <p className="role-notice">صاحب الشركة يملك جميع الصلاحيات دائمًا، حتى لا تُغلق الشركة على نفسها.</p>}

          {groups.map((g) => (
            <fieldset key={g.key} className="perm-group" disabled={!editable || busy}>
              <legend>{g.label}</legend>
              {g.items.map((p) => {
                const on = isOwner || draft.has(p.key);
                const locked = !on && !canGrant(p.key, held);
                return (
                  <label key={p.key} className={`perm-row${locked ? ' locked' : ''}`}>
                    <input type="checkbox" checked={on} disabled={locked} onChange={(e) => toggle(p.key, e.target.checked)} />
                    <span>
                      {permissionLabel(p.key, terms)}
                      {locked && editable && <small>ليس لديك هذه الصلاحية، فلا تستطيع منحها لأحد.</small>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ))}

          {editable && (
            <div className="role-actions">
              <button type="button" className="primary" disabled={!dirty || busy} onClick={save}>
                حفظ
              </button>
              <button type="button" disabled={!dirty || busy} onClick={() => load(role)}>
                تراجع
              </button>
              <span className="role-actions-spacer" />
              {role.is_system && role.customized && (
                <button type="button" disabled={busy} onClick={resetOrDelete}>
                  رجّع للافتراضي
                </button>
              )}
              {!role.is_system && (
                <button type="button" className="danger" disabled={busy || role.member_count > 0} onClick={resetOrDelete} title={role.member_count > 0 ? 'غيّر دور الموظفين الذين معهم هذا الدور الأول' : undefined}>
                  حذف الدور
                </button>
              )}
            </div>
          )}
          {editable && !role.is_system && role.member_count > 0 && (
            <p className="hint" style={{ margin: '8px 0 0' }}>
              لحذف هذا الدور، غيّر دور {role.member_count === 1 ? 'الموظف الذي يحمله' : `الموظفين الـ${role.member_count} الذين يحملونه`} من صفحة الحسابات أولًا.
            </p>
          )}
        </div>
      </div>
      {dialog}
      {toasts}
    </div>
  );
}

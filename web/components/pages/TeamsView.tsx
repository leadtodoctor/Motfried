'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/http';
import { withAl, withoutAl, type Terms } from '../../lib/terms';
import type { Team } from '../../lib/types';
import { useDialogs, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

const MAX_CODE = 20;

/**
 * الفرق: the original's groups (A, B, C), now a company's own list. A team lead sees only their team, and a
 * unit's leads go only to its team's reps, so the page says how many people and units each team holds.
 */
export function TeamsView({
  terms: t,
  initial,
  memberCounts,
  unitCounts,
  canManage,
}: {
  terms: Terms;
  initial: Team[];
  /** Active staff per team id; null when the viewer may not see accounts. */
  memberCounts: Record<number, number> | null;
  unitCounts: Record<number, number> | null;
  canManage: boolean;
}) {
  const [teams, setTeams] = useState(initial);
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  const reload = async () => setTeams(await apiRequest<Team[]>('/teams'));
  const check = (v: DialogValues, except?: number) => {
    if (v.code.length > MAX_CODE) return `الكود يجب ألا يزيد على ${MAX_CODE} حرفًا`;
    if (teams.some((x) => x.id !== except && x.code.trim().toLowerCase() === v.code.trim().toLowerCase())) return `الكود "${v.code}" مستخدم عند فريق آخر`;
    return null;
  };

  async function add() {
    const next = String.fromCharCode(65 + teams.length); // A, B, C… as in the original
    await openDialog({
      title: 'فريق جديد',
      confirmLabel: 'إضافة',
      fields: [
        { name: 'name', label: 'اسم الفريق', required: true, placeholder: 'مثلًا: فريق الصبح' },
        { name: 'code', label: 'الكود', required: true, value: teams.length < 26 ? next : '', hint: `الحرف الذي يظهر بجانب ${t.units} و${t.reps}، مثل A وB.` },
      ],
      validate: (v) => check(v),
      submit: async (v) => {
        await apiRequest('/teams', { method: 'POST', body: { name: v.name, code: v.code } });
        toast(`أُضيف ${v.name}`, 'good');
        await reload();
      },
    });
  }

  async function edit(team: Team) {
    await openDialog({
      title: `تعديل ${team.name}`,
      confirmLabel: 'حفظ',
      fields: [
        { name: 'name', label: 'اسم الفريق', required: true, value: team.name },
        { name: 'code', label: 'الكود', required: true, value: team.code },
      ],
      validate: (v) => check(v, team.id),
      submit: async (v) => {
        const body = { ...(v.name !== team.name && { name: v.name }), ...(v.code !== team.code && { code: v.code }) };
        if (!Object.keys(body).length) return;
        await apiRequest(`/teams/${team.id}`, { method: 'PATCH', body });
        toast('حُفظ الفريق', 'good');
        await reload();
      },
    });
  }

  return (
    <section>
      <div className="section-head">
        <h3>الفرق</h3>
        {canManage && (
          <button type="button" className="primary" onClick={add}>
            + فريق جديد
          </button>
        )}
      </div>
      <p className="hint">
        كل {t.unit} وكل {t.rep} تابع لفريق. {t.clients} يذهبون لـ{withoutAl(t.reps)} من نفس فريق {withAl(t.unit)} فقط، و{t.team_lead} يرى فريقه فقط.
      </p>

      {teams.length === 0 ? (
        <div className="empty">
          <strong>لا يوجد فرق بعد</strong>
          {canManage ? 'أضف أول فريق لتوزّع عليه العمل.' : 'ستظهر الفرق هنا عندما يضيفها المدير.'}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الكود</th>
                <th>الفريق</th>
                {memberCounts && <th>الموظفين</th>}
                {unitCounts && <th>{t.units}</th>}
                {canManage && <th />}
              </tr>
            </thead>
            <tbody>
              {teams.map((team) => (
                <tr key={team.id}>
                  <td>
                    <span className="badge tone-brand">{team.code}</span>
                  </td>
                  <td>
                    <strong>{team.name}</strong>
                  </td>
                  {memberCounts && <td>{memberCounts[team.id] ?? 0}</td>}
                  {unitCounts && <td>{unitCounts[team.id] ?? 0}</td>}
                  {canManage && (
                    <td>
                      <button type="button" onClick={() => edit(team)}>
                        تعديل
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

import '../../../../components/pages/saas.css';
import { TeamsView } from '../../../../components/pages/TeamsView';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../../lib/server-api';
import type { Doctor, Membership, Team } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

const TITLE = 'الفرق';

/** The company's teams (the original's groups A/B/C) with who and what belongs to each (GET/POST/PATCH /api/teams). */
export default async function TeamsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [teams, members, doctors] = await Promise.all([
    serverGet<Team[]>('/teams'),
    can.has('accounts.view') ? serverGet<Membership[]>('/company-memberships') : Promise.resolve(null),
    serverGet<Doctor[]>('/doctors'),
  ]);
  if (!teams.ok) return <EmptyState title={TITLE} message={teams.message} />;

  const count = <T,>(rows: T[] | null, team: (r: T) => number | null) => {
    if (!rows) return null;
    const m = new Map<number, number>();
    for (const r of rows) {
      const id = team(r);
      if (id != null) m.set(id, (m.get(id) ?? 0) + 1);
    }
    return Object.fromEntries(m);
  };

  return (
    <TeamsView
      terms={can.terms}
      initial={teams.data}
      memberCounts={count(members?.ok ? members.data.filter((m) => m.status === 'active') : null, (m) => m.team_id)}
      unitCounts={count(doctors.ok ? doctors.data.filter((d) => d.active) : null, (d) => d.team_id)}
      canManage={can.has('settings.manage') && can.canWrite}
    />
  );
}

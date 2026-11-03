import '../../../components/pages/pages.css';
import '../../../components/pages/saas.css';
import '../../../components/pages/leads.css';
import '../../../components/pages/worksheet.css';
import type { Rep } from '../../../components/pages/LeadForm';
import { WorksheetView } from '../../../components/pages/WorksheetView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor, Membership } from '../../../lib/types';
import type { WorksheetData } from '../../../lib/worksheet';

export const dynamic = 'force-dynamic';

/** #/worksheet in the original: one derived row per lead in the caller's reach, on /api/worksheet. */
export default async function WorksheetPage() {
  const can = await abilities();
  if (!can) return null;
  const TITLE = `متابعة ${can.terms.clients}`;
  if (!can.has('dashboard.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [sheet, doctors, members] = await Promise.all([
    serverGet<WorksheetData>('/worksheet'),
    serverGet<Doctor[]>('/doctors'),
    can.has('accounts.view') ? serverGet<Membership[]>('/company-memberships') : Promise.resolve(null),
  ]);
  // a sheet too big to build still gets the page, with the filters to narrow it
  if (!sheet.ok && sheet.status !== 400) return <EmptyState title={TITLE} message={sheet.message} />;

  const reps: Rep[] = (members?.ok ? members.data : [])
    .filter((m) => m.user && m.status === 'active' && m.role !== 'owner' && (m.user.status === 'active' || m.user.status === 'pending'))
    .map((m) => ({ user_id: m.user_id, name: m.user!.name, team_id: m.team_id }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  return (
    <WorksheetView
      terms={can.terms}
      initial={sheet.ok ? sheet.data : null}
      initialError={sheet.ok ? null : sheet.message}
      doctors={doctors.ok ? doctors.data : []}
      reps={reps}
      canManage={can.has('leads.manage') && can.canWrite}
    />
  );
}

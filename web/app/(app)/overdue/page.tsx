import '../../../components/pages/leads.css';
import { OverdueView } from '../../../components/pages/OverdueView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { OverduePage as OverdueData } from '../../../lib/followups';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

/** المتابعات المتأخرة: every follow-up whose time has passed and whose client is still waiting, oldest first, filtered and paged on the server. */
export default async function OverduePage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="المتابعات المتأخرة" message={NO_ACCESS} />;
  const [res, doctors] = await Promise.all([serverGet<OverdueData>('/followups/overdue'), serverGet<Doctor[]>('/doctors')]);
  if (!res.ok) return <EmptyState title="المتابعات المتأخرة" message={res.message} />;
  return <OverdueView terms={can.terms} initial={res.data} initialError={null} doctors={doctors.ok ? doctors.data : []} />;
}

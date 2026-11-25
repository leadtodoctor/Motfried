import '../../../../components/pages/settings.css';
import '../../../../components/pages/campaigns.css';
import { LeadStatusesView } from '../../../../components/pages/LeadStatusesView';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import type { LeadStatus, StatusKindInfo } from '../../../../lib/campaigns';
import { abilities, serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

const TITLE = 'حالات العملاء';

/** The company's own lead statuses: what the Setter picks after a call and what the campaign results count. */
export default async function LeadStatusesPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('settings.manage')) return <EmptyState title={TITLE} message={NO_ACCESS} />;
  const res = await serverGet<{ statuses: LeadStatus[]; kinds: StatusKindInfo[]; max: number }>('/lead-statuses');
  if (!res.ok) return <EmptyState title={TITLE} message={res.message} />;
  return <LeadStatusesView initial={res.data.statuses} kinds={res.data.kinds} max={res.data.max} canWrite={can.canWrite} />;
}

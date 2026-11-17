import { PoolView } from '../../../components/pages/DistributionViews';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="التوزيع والربط" message={NO_ACCESS} />;
  return <PoolView canEdit={can.canWrite} />;
}

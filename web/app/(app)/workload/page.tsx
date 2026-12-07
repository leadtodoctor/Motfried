import { WorkloadView } from '../../../components/pages/DistributionViews';
import '../../../components/pages/call-analytics.css';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="حمل العمل" message={NO_ACCESS} />;
  return <WorkloadView planWord={can.terms.plan} />;
}

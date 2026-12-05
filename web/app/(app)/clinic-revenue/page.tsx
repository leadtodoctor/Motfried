import { ClinicRevenueView } from '../../../components/pages/ClinicRevenueView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function ClinicRevenuePage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('finance.view')) return <EmptyState title="حسابات العيادات" message={NO_ACCESS} />;
  return <ClinicRevenueView canManage={can.canWrite && can.has('finance.manage')} />;
}

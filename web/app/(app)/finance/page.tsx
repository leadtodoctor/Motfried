import { FinanceView } from '../../../components/pages/FinanceView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function FinancePage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('finance.view')) return <EmptyState title="حسابات الموظفين" message={NO_ACCESS} />;
  return <FinanceView planWord={can.terms.plan} canManage={can.canWrite && can.has('finance.manage')} />;
}

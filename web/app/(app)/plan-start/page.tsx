import { PlanFollowupView } from '../../../components/pages/PlanFollowupView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function PlanStartPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title={can.terms.plan} message={NO_ACCESS} />;
  return <PlanFollowupView planWord={can.terms.plan} />;
}

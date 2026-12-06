import { RepsView } from '../../../components/pages/RepsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function RepsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="Call Center والأداء" message={NO_ACCESS} />;
  return <RepsView />;
}

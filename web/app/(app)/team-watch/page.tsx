import { TeamWatchView } from '../../../components/pages/TeamWatchView';
import '../../../components/pages/overview.css';
import '../../../components/pages/call-analytics.css';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function TeamWatchPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="رقابة الفريق" message={NO_ACCESS} />;
  return <TeamWatchView />;
}

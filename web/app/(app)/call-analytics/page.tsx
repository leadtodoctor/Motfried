import '../../../components/pages/call-analytics.css';
import { CallAnalyticsView } from '../../../components/pages/CallAnalyticsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** Call analytics and the Setters' phones' health, for whoever manages leads (the same permission as the API). */
export default async function CallAnalyticsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="تحليلات المكالمات" message={NO_ACCESS} />;
  return <CallAnalyticsView terms={can.terms} />;
}

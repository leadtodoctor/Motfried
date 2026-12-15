import { PlatformComplaintsView } from '../../../../components/pages/PlatformComplaintsView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import type { Complaint, ComplaintCounts } from '../../../../lib/complaints';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** الشكاوى والاقتراحات: what employees of every company sent from the app, with who sent each and from which company. */
export default async function PlatformComplaintsPage() {
  const res = await serverGet<{ items: Complaint[]; counts: ComplaintCounts }>('/platform-admin/complaints');
  if (!res.ok) return <EmptyState title="الشكاوى والاقتراحات" message={res.message} />;
  return <PlatformComplaintsView initial={res.data.items} initialCounts={res.data.counts} />;
}

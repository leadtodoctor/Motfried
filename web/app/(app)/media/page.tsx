import type { Metadata } from 'next';
import { MediaDashboard } from '../../../components/pages/MediaDashboard';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'داشبورد الميديا' };

/** داشبورد الميديا inside the system's shell: the media buyer's only page, and one page of the CRM Admin's menu. */
export default async function MediaPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('media.view')) return <EmptyState title="داشبورد الميديا" message={NO_ACCESS} />;
  return <MediaDashboard embedded userName={can.me.name} backHref={null} />;
}

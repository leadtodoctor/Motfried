import '../../../components/pages/pages.css';
import '../../../components/pages/campaigns.css';
import { CampaignsView } from '../../../components/pages/CampaignsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { CampaignsPage as CampaignsData } from '../../../lib/campaigns';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

/** الحملات: the company's campaigns, searched, filtered by doctor and paged on the server; a new one is made through the wizard. */
export default async function CampaignsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('doctors.manage')) return <EmptyState title={can.terms.campaigns} message={NO_ACCESS} />;
  const [rows, doctors] = await Promise.all([serverGet<CampaignsData>('/campaigns/browse'), serverGet<Doctor[]>('/doctors')]);
  if (!rows.ok) return <EmptyState title={can.terms.campaigns} message={rows.message} />;
  return <CampaignsView terms={can.terms} initial={rows.data} doctors={doctors.ok ? doctors.data : []} canManage={can.canWrite} />;
}

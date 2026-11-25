import '../../../components/pages/pages.css';
import '../../../components/pages/campaigns.css';
import { CampaignsView } from '../../../components/pages/CampaignsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { CampaignRow } from '../../../lib/campaigns';
import { abilities, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** الحملات: the company's campaigns; a new one is made through the wizard. */
export default async function CampaignsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('doctors.manage')) return <EmptyState title={can.terms.campaigns} message={NO_ACCESS} />;
  const rows = await serverGet<CampaignRow[]>('/campaigns');
  if (!rows.ok) return <EmptyState title={can.terms.campaigns} message={rows.message} />;
  return <CampaignsView terms={can.terms} rows={rows.data} canManage={can.canWrite} />;
}

import '../../../../components/pages/pages.css';
import '../../../../components/pages/campaigns.css';
import { CampaignWizard } from '../../../../components/pages/CampaignWizard';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import type { CampaignDetail } from '../../../../lib/campaigns';
import { abilities, serverGet } from '../../../../lib/server-api';
import type { Doctor, Service } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

/** The campaign wizard on an existing campaign: every step shows what is saved and can be changed. */
export default async function EditCampaignPage({ params }: { params: { id: string } }) {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('doctors.manage') || !can.canWrite) return <EmptyState title={can.terms.campaigns} message={NO_ACCESS} />;
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) return <EmptyState title={can.terms.campaigns} message="الحملة غير موجودة" />;
  const [campaign, doctors, services] = await Promise.all([
    serverGet<CampaignDetail>(`/campaigns/${id}`),
    serverGet<Doctor[]>('/doctors'),
    serverGet<Service[]>('/services'),
  ]);
  if (!campaign.ok) return <EmptyState title={can.terms.campaigns} message={campaign.message} />;
  if (!doctors.ok) return <EmptyState title={can.terms.campaigns} message={doctors.message} />;
  return <CampaignWizard terms={can.terms} doctors={doctors.data} services={services.ok ? services.data : []} initial={campaign.data} />;
}

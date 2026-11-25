import '../../../../components/pages/pages.css';
import '../../../../components/pages/campaigns.css';
import { CampaignWizard } from '../../../../components/pages/CampaignWizard';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../../lib/server-api';
import type { Doctor, Service } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

/** The campaign wizard, starting a new campaign. */
export default async function NewCampaignPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('doctors.manage') || !can.canWrite) return <EmptyState title={can.terms.campaigns} message={NO_ACCESS} />;
  const [doctors, services] = await Promise.all([serverGet<Doctor[]>('/doctors'), serverGet<Service[]>('/services')]);
  if (!doctors.ok) return <EmptyState title={can.terms.campaigns} message={doctors.message} />;
  return <CampaignWizard terms={can.terms} doctors={doctors.data} services={services.ok ? services.data : []} initial={null} />;
}

import { ClinicPagesView } from '../../../components/pages/ClinicPagesView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

export default async function ClinicPagesPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="صفحات العيادات" message={NO_ACCESS} />;
  const doctors = await serverGet<Doctor[]>('/doctors');
  if (!doctors.ok) return <EmptyState title="صفحات العيادات" message={doctors.message} />;
  return <ClinicPagesView doctors={doctors.data.filter((d) => d.active)} canManage={can.has('doctors.manage')} />;
}

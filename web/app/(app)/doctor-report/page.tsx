import { DoctorReportView } from '../../../components/pages/DoctorReportView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';
import { withAl } from '../../../lib/terms';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

export default async function DoctorReportPage() {
  const can = await abilities();
  if (!can) return null;
  const title = `تقرير ${withAl(can.terms.unit)}`;
  if (!can.has('dashboard.view')) return <EmptyState title={title} message={NO_ACCESS} />;
  const doctors = await serverGet<Doctor[]>('/doctors');
  if (!doctors.ok) return <EmptyState title={title} message={doctors.message} />;
  return <DoctorReportView doctors={doctors.data} terms={can.terms} clinic={can.me.company?.industry === 'clinic'} canWrite={can.canWrite && !can.me.view_as} />;
}

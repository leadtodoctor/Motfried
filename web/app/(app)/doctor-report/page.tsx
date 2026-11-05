import { DoctorReportView } from '../../../components/pages/DoctorReportView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

export default async function DoctorReportPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="تقرير الدكتور" message={NO_ACCESS} />;
  const doctors = await serverGet<Doctor[]>('/doctors');
  if (!doctors.ok) return <EmptyState title="تقرير الدكتور" message={doctors.message} />;
  return <DoctorReportView doctors={doctors.data} terms={can.terms} />;
}

import { AttendanceView } from '../../../components/pages/AttendanceView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function AttendancePage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('leads.manage')) return <EmptyState title="الحضور والغياب" message={NO_ACCESS} />;
  return <AttendanceView canEdit={can.canWrite} />;
}

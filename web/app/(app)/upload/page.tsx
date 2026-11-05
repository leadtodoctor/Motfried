import { UploadView } from '../../../components/pages/UploadView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor } from '../../../lib/types';

export const dynamic = 'force-dynamic';

export default async function UploadPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('uploads.manage')) return <EmptyState title="رفع الشيتات" message={NO_ACCESS} />;
  const doctors = await serverGet<Doctor[]>('/doctors');
  if (!doctors.ok) return <EmptyState title="رفع الشيتات" message={doctors.message} />;
  return <UploadView doctors={doctors.data} canWrite={can.canWrite} />;
}

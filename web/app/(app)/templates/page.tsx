import { TemplatesView } from '../../../components/pages/TemplatesView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { abilities } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function TemplatesPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="نصوص الرسائل" message={NO_ACCESS} />;
  return <TemplatesView canEdit={can.canWrite && can.has('templates.manage')} />;
}

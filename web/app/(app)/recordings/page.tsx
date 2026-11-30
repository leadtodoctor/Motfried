import '../../../components/pages/pages.css';
import { RecordingsView, type RecordingAlert, type RecordingRow } from '../../../components/pages/RecordingsView';
import { EmptyState } from '../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** تسجيلات المكالمات: the audio of every rep's calls, for roles holding recordings.manage only. */
export default async function RecordingsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('recordings.manage')) return <EmptyState title="تسجيلات المكالمات" message="هذه الصفحة للمسؤول فقط." />;
  const [res, alerts] = await Promise.all([serverGet<{ total: number; items: RecordingRow[] }>('/recordings'), serverGet<RecordingAlert[]>('/recordings/alerts')]);
  if (!res.ok) return <EmptyState title="تسجيلات المكالمات" message={res.message} />;
  return <RecordingsView initial={res.data.items} total={res.data.total} alerts={alerts.ok ? alerts.data : []} />;
}

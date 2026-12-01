import '../../../components/pages/pages.css';
import { RecordingsView, type RecordingAlert, type RecordingRow } from '../../../components/pages/RecordingsView';
import { EmptyState } from '../../../components/ui/EmptyState';
import { abilities, getSession, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** تسجيلات المكالمات: the audio of every rep's calls, for roles holding recordings.manage only. */
export default async function RecordingsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('recordings.manage')) return <EmptyState title="تسجيلات المكالمات" message="هذه الصفحة للمسؤول فقط." />;
  const [res, alerts, session] = await Promise.all([serverGet<{ total: number; items: RecordingRow[] }>('/recordings'), serverGet<RecordingAlert[]>('/recordings/alerts'), getSession()]);
  if (!res.ok) return <EmptyState title="تسجيلات المكالمات" message={res.message} />;
  // only the company's CRM Admin closes a missing-recording alert («تم الاطلاع»)
  const canClose = session.kind === 'user' && session.me.role === 'owner' && !session.me.view_as;
  return <RecordingsView initial={res.data.items} total={res.data.total} alerts={alerts.ok ? alerts.data : []} canCloseAlerts={canClose} />;
}

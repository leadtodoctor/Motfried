import { AppReleaseView } from '../../../../components/pages/AppReleaseView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function AppReleasePage() {
  const res = await serverGet<{ current: { versionCode: number; versionName: string; notes: string | null; mandatory: boolean } | null }>('/app-release');
  if (!res.ok) return <EmptyState title="إصدار التطبيق" message={res.message} />;
  return <AppReleaseView initial={res.data.current} />;
}

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MediaDashboard } from '../../components/pages/MediaDashboard';
import { NoAccess } from '../../components/shell/NoAccess';
import { getSession } from '../../lib/server-api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'داشبورد الميديا' };

/** داشبورد الميديا: the media buyer's whole view (the CRM Admin opens it from the menu). A page of its own, no sidebar. */
export default async function MediaPage() {
  const session = await getSession();
  if (session.kind === 'anonymous') redirect('/login?next=/media');
  if (session.kind === 'must-change') redirect('/change-password');
  if (session.kind === 'error') return <NoAccess kind="error" />;
  const { me } = session;
  if (me.platform_role === 'platform_admin' && !me.view_as) redirect('/platform');
  if (!me.permissions.includes('media.view')) redirect('/');
  return <MediaDashboard userName={me.name} backHref={me.permissions.includes('dashboard.view') ? '/' : null} />;
}

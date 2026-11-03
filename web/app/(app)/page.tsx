import { redirect } from 'next/navigation';
import { PagePlaceholder } from '../../components/shell/PagePlaceholder';
import { billingOnly } from '../../lib/me';
import { NAV } from '../../lib/nav';
import { getSession } from '../../lib/server-api';

export default async function OverviewPage() {
  // A company that cannot work until it pays lands where it can do something about it.
  const session = await getSession();
  if (session.kind === 'user' && billingOnly(session.me)) redirect('/billing');
  return <PagePlaceholder title={NAV[0].label} />;
}

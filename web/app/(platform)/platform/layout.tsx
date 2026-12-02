import '../../../components/pages/pages.css';
import '../../../components/pages/saas.css';
import '../../../components/pages/platform.css';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppShell } from '../../../components/shell/AppShell';
import { NoAccess } from '../../../components/shell/NoAccess';
import { OnboardingTour } from '../../../components/shell/OnboardingTour';
import { platformTour } from '../../../lib/tour';
import { groupedNav, PLATFORM_NAV } from '../../../lib/nav';
import { getSession } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'إدارة المنصة — متفرّد', robots: { index: false, follow: false } };

/** The platform administrator's shell: the dashboard's frame with the platform's own menu. Everyone else goes back. */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session.kind === 'anonymous') redirect('/login?next=/platform');
  if (session.kind === 'must-change') redirect('/change-password');
  if (session.kind === 'error') return <NoAccess kind="error" />;
  if (session.me.platform_role !== 'platform_admin') redirect('/');

  return (
    <AppShell groups={groupedNav(PLATFORM_NAV)} userName={session.me.name} brandName="إدارة المنصة" roleLabel="مدير المنصة">
      <OnboardingTour steps={platformTour(PLATFORM_NAV.map((n) => n.id), session.me.name)} userId={session.me.id} autoStart persist={false} direct />
      {children}
    </AppShell>
  );
}

import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AppShell } from '../../components/shell/AppShell';
import { NoAccess } from '../../components/shell/NoAccess';
import { getSession } from '../../lib/server-api';
import { accessFor } from '../../lib/me';
import { headers } from 'next/headers';
import { NAV, SAAS_NAV, canOpen, groupedNav, localizeNav, navFor } from '../../lib/nav';
import { billingOnly } from '../../lib/me';

const ROLE_LABEL: Record<string, string> = { owner: 'مالك الشركة', admin: 'مدير CRM', team_lead: 'قائد فريق', sales: 'سيلز' };
const roleLabel = (r: string | null) => (r ? ROLE_LABEL[r] ?? r : undefined);

export const dynamic = 'force-dynamic'; // the menu depends on who is looking

const READ_ONLY_NOTICE = 'الاشتراك منتهي: تقدر تشوف بيانات الشركة بس. جدّد الاشتراك عشان الفريق يكمّل الشغل.';
const BLOCKED_NOTICE = 'الاشتراك مش شغال، فالشغل واقف دلوقتي وبياناتكم كلها محفوظة. ادفع من هنا عشان الفريق يرجع.';
const RENEW = (
  <Link href="/billing" style={{ fontWeight: 650, color: 'inherit' }}>
    جدّد الاشتراك ←
  </Link>
);

/** The browser tab carries the company's own name (white-label). */
export async function generateMetadata(): Promise<Metadata> {
  const session = await getSession();
  const name = session.kind === 'user' ? session.me.company?.name : undefined;
  return name ? { title: `${name} — لوحة التحكم` } : {};
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session.kind === 'anonymous') redirect('/login');
  if (session.kind === 'must-change') redirect('/change-password');
  if (session.kind === 'error') return <NoAccess kind="error" />;

  const { me } = session;
  const access = accessFor(me);
  // A lapsed or unpaid company: whoever can pay gets a shell with the billing page only, instead of a dead end.
  if (billingOnly(me)) {
    return (
      <AppShell
        groups={groupedNav(navFor(SAAS_NAV.filter((n) => n.id === 'billing'), me.permissions))}
        userName={me.name}
        brandName={me.company?.name || undefined}
        logoUrl={me.company?.logo_url}
        banner={<>{BLOCKED_NOTICE} {RENEW}</>}
      >
        {children}
      </AppShell>
    );
  }
  // The platform administrator has no company dashboard: their pages are /platform.
  if (access === 'platform') redirect('/platform');
  if (access !== 'dashboard') return <NoAccess kind={access} name={me.name} />;

  // A page the role has no permission for is not only hidden from the menu: opening its address shows no data either.
  const full = localizeNav([...NAV, ...SAAS_NAV], me.company);
  const allowed = navFor(full, me.permissions);
  const open = canOpen(full, allowed, headers().get('x-pathname') ?? '/');

  return (
    <AppShell
      roleLabel={roleLabel(me.role)}
      groups={groupedNav(allowed)}
      userName={me.name}
      brandName={me.company?.name || undefined}
      logoUrl={me.company?.logo_url}
      banner={me.entitlement?.read_only ? <>{READ_ONLY_NOTICE} {me.permissions.includes('billing.view') && RENEW}</> : undefined}
    >
      {open ? children : (
        <div className="forbidden">
          <span className="material-symbols-outlined" aria-hidden="true">lock</span>
          <h1>الصفحة دي مش ضمن صلاحياتك</h1>
          <p>لو محتاجها كلّم مالك الشركة عشان يديك الصلاحية.</p>
          <Link href="/" className="btn">رجوع للوحة</Link>
        </div>
      )}
    </AppShell>
  );
}

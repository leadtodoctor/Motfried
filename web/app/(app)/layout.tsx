import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChatWidget } from '../../components/chat/ChatWidget';
import { VerifyEmailBanner } from '../../components/auth/VerifyEmailBanner';
import { AppShell } from '../../components/shell/AppShell';
import { NoAccess } from '../../components/shell/NoAccess';
import { TermsProvider } from '../../components/shell/TermsProvider';
import { OnboardingTour } from '../../components/shell/OnboardingTour';
import { GuidedSetup } from '../../components/shell/GuidedSetup';
import { RecordingAlertsBadge } from '../../components/shell/RecordingAlertsBadge';
import { companyTour } from '../../lib/tour';
import { readTerms } from '../../lib/terms';
import { getSession } from '../../lib/server-api';
import { accessFor } from '../../lib/me';
import { headers } from 'next/headers';
import { NAV, SAAS_NAV, canOpen, groupedNav, localizeNav, navFor, withInline } from '../../lib/nav';
import { billingOnly } from '../../lib/me';
import { viewBase } from '../../lib/view';

const ROLE_LABEL: Record<string, string> = { owner: 'CRM Admin', sales: 'Call Center', media_buyer: 'Media Buyer' };
const roleLabel = (r: string | null) => (r ? ROLE_LABEL[r] ?? r : undefined);

export const dynamic = 'force-dynamic'; // the menu depends on who is looking

const READ_ONLY_NOTICE = 'الاشتراك منتهٍ: يمكنك الاطلاع على بيانات الشركة فقط. جدّد الاشتراك ليتمكّن الفريق من متابعة العمل.';
const BLOCKED_NOTICE = 'الاشتراك غير فعّال، والعمل متوقف حاليًا وبياناتكم كلها محفوظة. ادفع من هنا ليعود الفريق إلى العمل.';
const RENEW = (
  <Link href="/billing" style={{ fontWeight: 650, color: 'inherit' }}>
    جدّد الاشتراك ←
  </Link>
);

/** The browser tab carries the company's own name (white-label). */
export async function generateMetadata(): Promise<Metadata> {
  const session = await getSession();
  const name = session.kind === 'user' ? session.me.company?.name : undefined;
  // a company's dashboard is never for search engines
  const robots = { index: false, follow: false };
  return name ? { title: `${name} — لوحة التحكم`, robots } : { title: 'متفرّد — لوحة التحكم', robots };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session.kind === 'anonymous') redirect('/login');
  if (session.kind === 'must-change') redirect('/change-password');
  if (session.kind === 'error') return <NoAccess kind="error" />;

  const { me } = session;
  const access = accessFor(me);
  // A company that signed itself up opens nothing until its owner confirms the email (accounts an admin made are confirmed).
  if (me.email_verified === false && !me.view_as && access !== 'platform') redirect('/verify-email');
  // A lapsed or unpaid company: whoever can pay gets a shell with the billing page only, instead of a dead end.
  if (billingOnly(me) && !me.view_as) {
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
  // The media buyer's whole view is the media dashboard: the same shell, with its one menu item.
  const mediaOnly = access === 'no-dashboard' && me.permissions.includes('media.view');
  if (mediaOnly && (headers().get('x-pathname') ?? '/') !== '/media') redirect('/media');
  if (access !== 'dashboard' && !mediaOnly) return <NoAccess kind={access} name={me.name} />;

  // A page the role has no permission for is not only hidden from the menu: opening its address shows no data either.
  const full = localizeNav([...withInline(NAV), ...SAAS_NAV], me.company);
  // the media buyer's menu is the media dashboard alone (pages with no permission of their own are the dashboard's)
  const allowed = mediaOnly ? navFor(full, me.permissions).filter((n) => n.id === 'media') : navFor(full, me.permissions);
  const open = canOpen(full, allowed, headers().get('x-pathname') ?? '/');
  const base = me.view_as && me.company_id ? viewBase(me.company_id) : undefined;
  const navIds = allowed.map((n) => n.id);
  const groupTitles = groupedNav(allowed).map((g) => g.title).filter((x): x is string => !!x);
  // The guided setup is the company owner's: creating accounts, units and campaigns needs their pages.
  const canSetUp = !me.view_as && me.role === 'owner' && ['accounts', 'doctors', 'campaigns'].every((id) => navIds.includes(id));

  return (
    <AppShell
      roleLabel={roleLabel(me.role)}
      groups={groupedNav(allowed)}
      userName={me.name}
      brandName={me.company?.name || undefined}
      logoUrl={me.company?.logo_url}
      basePath={base}
      banner={
        me.view_as ? (
          <span className="view-bar">
            <span>تعرض لوحة <b>{me.company?.name}</b> بصفتك مدير المنصة، للعرض فقط.</span>
            <Link href={`/platform/companies/${me.company_id ?? ''}`} className="btn primary">
              <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
              رجوع لإدارة المنصة
            </Link>
          </span>
        ) : me.entitlement?.read_only ? (
          <>{READ_ONLY_NOTICE} {me.permissions.includes('billing.view') && RENEW}</>
        ) : me.email_verified === false ? (
          <VerifyEmailBanner email={me.email} />
        ) : undefined
      }
    >
      {/* the count of answered lead calls with no recording, on «تسجيلات المكالمات» */}
      {/* no missing-recording alerts for a company that switched «تسجيل المكالمات» off */}
      {!me.view_as && me.permissions.includes('recordings.manage') && me.company?.features?.call_recording !== false && <RecordingAlertsBadge />}
      {/* the chat corner button: a company's own people only (not the platform admin viewing a company) */}
      {!me.view_as && <ChatWidget />}
      {/* the welcome windows: open by themselves on a person's first visit, and again from «جولة تعريفية» */}
      <OnboardingTour
        steps={companyTour(navIds, readTerms(me.company?.terms), { name: me.name, owner: me.role === 'owner', mediaOnly })}
        userId={me.id}
        autoStart={!me.view_as && !canSetUp}
        persist={!me.view_as}
        direct={!!me.view_as}
      />
      {/* a new owner's first visit: the guided setup, doing the real work step by step */}
      {!me.view_as && (
        <GuidedSetup terms={readTerms(me.company?.terms)} userId={me.id} name={me.name} navIds={navIds} groups={groupTitles} canSetUp={canSetUp} autoStart={canSetUp} />
      )}
      <TermsProvider terms={me.company?.terms} industry={me.company?.industry}>
      {open ? children : (
        <div className="forbidden">
          <span className="material-symbols-outlined" aria-hidden="true">lock</span>
          <h1>هذه الصفحة غير ضمن صلاحياتك</h1>
          <p>إذا كنت بحاجة إليها فتواصل مع مالك الشركة ليمنحك الصلاحية.</p>
          <Link href={base ?? '/'} className="btn">رجوع للوحة</Link>
        </div>
      )}
      </TermsProvider>
    </AppShell>
  );
}

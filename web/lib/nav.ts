/**
 * The sidebar: the original dashboard's pages, titles, groups and order (its NAV in app.js), with the
 * pages it restricted to admin roles now asking for a permission instead of a role name.
 * The original's "app release" page is not here: publishing the APK is a platform operation in a SaaS.
 * New SaaS pages (billing, settings, platform) are added when they are built, from the same tokens.
 *
 * NAV keeps the original's (clinic) titles; localizeNav() puts a company's own words into them and drops the
 * clinic-only pages a company has switched off.
 */
import { withAl, type FeatureKey, type Terms } from './terms';

export interface NavItem {
  id: string;
  label: string;
  /** Group title shown before this item; null continues the previous group. */
  group: string | null;
  href: string;
  /** Permission the page needs; the API enforces it too, hiding is only courtesy. */
  permission?: string;
  /** Name of a live counter shown on the item (filled by the page that owns it). */
  badge?: string;
  /** The Material Symbol the company picked for this page (settings → أيقونات القائمة); NAV_ICON otherwise. */
  icon?: string;
}

const item = (id: string, label: string, group: string | null, extra: Partial<NavItem> = {}): NavItem => ({
  id,
  label,
  group,
  href: id === 'overview' ? '/' : `/${id}`,
  ...extra,
});

export const NAV: NavItem[] = [
  item('overview', 'نظرة عامة', null, { permission: 'dashboard.view' }),

  item('leads', 'العملاء', 'العمل اليومي'),
  item('worksheet', 'متابعة العملاء', null),
  item('bookings', 'الحجوزات والتذكيرات', null),
  item('reminders', 'المتابعات', null),
  item('plan-start', 'الخطة العلاجية', null),
  item('overdue', 'المتابعات المتأخرة', null, { badge: 'overdue' }),
  item('calls', 'سجل المكالمات', null),

  item('reps', 'Call Center والأداء', 'الفريق'),
  item('call-analytics', 'تحليلات المكالمات', null, { permission: 'leads.manage' }),
  item('distribution', 'التوزيع والربط', null, { permission: 'leads.manage' }),
  item('workload', 'حمل العمل والتوزيع اليدوي', null, { permission: 'leads.manage' }),
  item('attendance', 'الحضور والغياب', null, { permission: 'accounts.view' }),

  item('upload', 'رفع الشيتات', 'البيانات', { permission: 'uploads.manage' }),
  item('doctors', 'الأطباء', null, { permission: 'doctors.manage' }),
  item('doctor-report', 'تقرير الدكتور', null),

  item('finance', 'حسابات الموظفين', 'المالية', { permission: 'finance.view' }),

  item('services', 'الخدمات', 'الإعدادات', { permission: 'services.manage' }),
  item('templates', 'نصوص الرسائل', null, { permission: 'templates.manage' }),
  item('accounts', 'الحسابات والصلاحيات', null, { permission: 'accounts.manage' }),
];

/**
 * New SaaS pages, listed after the original's menu (NAV stays the original's, item for item). Each continues the
 * group before it unless it names its own.
 */
export const SAAS_NAV: NavItem[] = [
  item('company-settings', 'إعدادات الشركة', null, { href: '/settings/company', permission: 'settings.manage' }),
  item('call-policy', 'سياسة المكالمات', null, { href: '/settings/call-policy', permission: 'settings.manage' }),
  item('lead-statuses', 'حالات العملاء', null, { href: '/settings/lead-statuses', permission: 'settings.manage' }),
  item('roles', 'الأدوار والصلاحيات', null, { href: '/settings/roles', permission: 'roles.view' }),
  item('billing', 'الاشتراك والدفع', null, { permission: 'billing.view' }),
  item('assistant-credits', 'رصيد المساعد الذكي', null, { permission: 'dashboard.view' }),
  item('recordings', 'تسجيلات المكالمات', null, { permission: 'recordings.manage', badge: 'recordings' }),
];

/** New pages that sit inside one of the original's groups, after the item they follow (the original NAV stays untouched). */
export const SAAS_INLINE: { after: string; item: NavItem }[] = [
  { after: 'reps', item: item('team-watch', 'رقابة الفريق', null, { permission: 'leads.manage' }) },
  { after: 'doctors', item: item('campaigns', 'الحملات', null, { permission: 'doctors.manage' }) },
  { after: 'doctor-report', item: item('clinic-pages', 'صفحات العيادات', null, { permission: 'dashboard.view' }) },
  { after: 'doctor-report', item: item('media', 'لوحة الميديا', null, { permission: 'media.view' }) },
];

/** NAV with the inline SaaS pages placed where they belong. */
export function withInline(nav: NavItem[]): NavItem[] {
  return nav.flatMap((n) => [n, ...SAAS_INLINE.filter((x) => x.after === n.id).map((x) => x.item)]);
}

/** The platform administrator's own menu (/platform/*): they belong to no company, so none of NAV applies. */
export const PLATFORM_NAV: NavItem[] = [
  item('platform', 'نظرة عامة', 'إدارة المنصة', { href: '/platform' }),
  item('platform-companies', 'الشركات', null, { href: '/platform/companies' }),
  item('platform-payments', 'مراجعة المدفوعات', null, { href: '/platform/payments' }),
  item('platform-assistant-credits', 'رصيد المساعد الذكي', null, { href: '/platform/assistant-credits' }),
  item('platform-plans', 'الباقات والأسعار', null, { href: '/platform/plans' }),
  item('platform-meetings', 'مواعيد الاشتراك', null, { href: '/platform/meetings' }),
  item('platform-app-release', 'إصدار التطبيق', null, { href: '/platform/app-release' }),
  item('platform-recordings', 'تسجيلات المكالمات', null, { href: '/platform/recordings' }),
  item('platform-complaints', 'الشكاوى والاقتراحات', null, { href: '/platform/complaints' }),
  item('platform-support', 'الدعم', null, { href: '/platform/support' }),
];

/** Titles built from the company's words; with the clinic words each one is exactly the original title. */
const TITLES: Partial<Record<string, (t: Terms) => string>> = {
  leads: (t) => t.clients,
  worksheet: (t) => `متابعة ${t.clients}`,
  bookings: (t) => `${t.bookings} والتذكيرات`,
  'plan-start': (t) => t.plan,
  reps: (t) => `${t.reps} والأداء`,
  reminders: (t) => t.followups,
  overdue: (t) => `${t.followups} المتأخرة`,
  'clinic-pages': (t) => `صفحات ${t.places}`,
  doctors: (t) => t.units,
  'doctor-report': (t) => `تقرير ${withAl(t.unit)}`,
  campaigns: (t) => t.campaigns,
  services: (t) => t.services,
};

/** Pages that belong to an optional (clinic-only) feature. */
const FEATURE_OF: Partial<Record<string, FeatureKey>> = {
  'plan-start': 'plan_followup',
  'doctor-report': 'unit_report',
  'clinic-pages': 'unit_portal',
  // «تسجيل المكالمات» switched off in the company settings: the company records no calls
  recordings: 'call_recording',
};

/** The menu in a company's own words, without the optional pages it has switched off. */
export function localizeNav(
  nav: NavItem[],
  company: { terms: Terms; features: Record<FeatureKey, boolean>; nav_icons?: Record<string, string> } | null,
): NavItem[] {
  if (!company) return nav;
  return nav
    .filter((n) => {
      const f = FEATURE_OF[n.id];
      return !f || company.features[f];
    })
    .map((n) => {
      const title = TITLES[n.id];
      const icon = company.nav_icons?.[n.id];
      return title || icon ? { ...n, ...(title ? { label: title(company.terms) } : {}), ...(icon ? { icon } : {}) } : n;
    });
}

/** The pages a principal may see. Only the permission list counts, never a role name. */
export function navFor(nav: NavItem[], permissions: readonly string[] | undefined): NavItem[] {
  const held = new Set(permissions ?? []);
  return nav.filter((n) => !n.permission || held.has(n.permission));
}

/** The original rejects sales accounts at dashboard login: opening the dashboard needs dashboard.view. */
export function canEnterDashboard(permissions: readonly string[] | undefined): boolean {
  return !!permissions?.includes('dashboard.view');
}

export interface NavGroup {
  title: string | null;
  items: NavItem[];
}

/** Items in sections, a new section starting wherever the original printed a group title. */
export function groupedNav(items: NavItem[]): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const n of items) {
    if (n.group !== null || groups.length === 0) groups.push({ title: n.group, items: [] });
    groups[groups.length - 1].items.push(n);
  }
  return groups;
}

export const matches = (item: NavItem, pathname: string) =>
  item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);

/** The menu item for this address: the most specific match, so /platform/companies is not also /platform. */
export const currentItem = (items: NavItem[], pathname: string) =>
  items.filter((n) => matches(n, pathname)).sort((a, b) => b.href.length - a.href.length)[0];

/** Material Symbols icon per page, used by the icon rail. */
export const NAV_ICON: Record<string, string> = {
  overview: 'query_stats', leads: 'group', worksheet: 'fact_check', bookings: 'event', reminders: 'notifications_active',
  'plan-start': 'healing', overdue: 'alarm', calls: 'call', reps: 'groups', 'call-analytics': 'monitoring', distribution: 'hub', workload: 'balance',
  attendance: 'event_available', upload: 'database', doctors: 'stethoscope', 'doctor-report': 'summarize', campaigns: 'ads_click', 'clinic-pages': 'storefront', media: 'campaign', finance: 'payments', 'team-watch': 'visibility',
  services: 'tune', templates: 'chat', accounts: 'manage_accounts', 'company-settings': 'settings', 'call-policy': 'phone_in_talk', 'lead-statuses': 'label', recordings: 'graphic_eq', roles: 'admin_panel_settings',
  billing: 'receipt_long', 'assistant-credits': 'smart_toy', 'platform-assistant-credits': 'smart_toy', platform: 'dashboard', 'platform-companies': 'apartment',
  'platform-payments': 'fact_check', 'platform-plans': 'sell', 'platform-app-release': 'system_update', 'platform-recordings': 'graphic_eq', 'platform-complaints': 'feedback', 'platform-support': 'support_agent',
};

/** The icon a menu item shows: the company's pick, the default for the page, or a plain circle. */
export const navIcon = (n: Pick<NavItem, 'id' | 'icon'>) => n.icon ?? NAV_ICON[n.id] ?? 'circle';

/** Whether a principal may open this address: true for addresses that are no menu page (the API still checks). */
export function canOpen(nav: NavItem[], allowed: NavItem[], pathname: string): boolean {
  const page = currentItem(nav, pathname);
  return !page || allowed.some((n) => n.id === page.id);
}

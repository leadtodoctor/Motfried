/**
 * Roles and permissions (GET /api/roles, /api/permissions): the API describes them in English for developers;
 * the dashboard names them in Arabic here. test/roles.test.ts fails when the backend catalogue gains a
 * permission or a group without an Arabic name.
 */
import type { Terms } from './terms';

/** GET /api/permissions */
export interface PermissionDef {
  key: string;
  group: string;
  description: string;
}

/** GET /api/roles */
export interface RoleView {
  key: string;
  name: string;
  description?: string;
  is_system: boolean;
  customized: boolean;
  permissions: string[];
  member_count: number;
}

export const OWNER_KEY = 'owner';

/** Group titles, in the order the editor shows them. */
export const GROUPS: { key: string; label: string }[] = [
  { key: 'leads', label: 'العمل والعملاء' },
  { key: 'reports', label: 'لوحة المتابعة والتقارير' },
  { key: 'accounts', label: 'الحسابات والفرق' },
  { key: 'settings', label: 'الإعدادات' },
  { key: 'finance', label: 'المالية' },
  { key: 'billing', label: 'الاشتراك والدفع' },
  { key: 'security', label: 'الأمان والأدوار' },
];

/** Every permission in plain Arabic; a few use the company's own words. */
export function permissionLabel(key: string, t: Terms): string {
  const labels: Record<string, string> = {
    'leads.work': `عمل ${t.reps}: سحب ${t.clients} وتسجيل نتائج المكالمات و${t.bookings} والمتابعات`,
    'leads.manage': `إضافة ${t.clients} وتعديلهم ومسحهم، ونقل ${t.bookings}، وإرجاع ${t.clients} للمخزون`,
    'uploads.manage': 'رفع شيتات Excel وربط Google Sheets',
    'doctors.manage': `إدارة ${t.units} و${t.campaigns} وربط ${t.reps} بيهم`,
    'dashboard.view': 'فتح لوحة التحكم',
    'reports.view': 'تقارير الأداء والتاريخ',
    'finance.view': 'مشاهدة الحسابات المالية',
    'finance.manage': 'تسجيل وتعديل الحسابات المالية',
    'recordings.manage': 'الاستماع لتسجيلات المكالمات وحذفها',
    'media.view': 'فتح لوحة الميديا والتقرير الأسبوعي وتصديرهما',
    // no teams any more: the permission stays in the catalogue and is always on
    'scope.all_teams': 'العمل على الشركة كلها (مفعّل دائمًا)',
    'accounts.view': 'مشاهدة حسابات الفريق',
    'accounts.manage': `إنشاء وتعديل حسابات ${t.reps}`,
    'accounts.admin': 'إنشاء مسؤولين ورؤساء فرق، وإيقاف أي حساب',
    'accounts.unrestrict': 'تشغيل وقفل "بدون قيود" لأي حساب',
    'settings.manage': 'تغيير إعدادات الشركة والفرق',
    'templates.manage': 'تعديل نصوص الرسائل',
    'services.manage': `إدارة ${t.services}`,
    'roles.view': 'مشاهدة الأدوار وصلاحياتها',
    'roles.manage': 'إنشاء أدوار وتغيير صلاحياتها',
    'data.backup': 'تحميل نسخة من بيانات الشركة',
    'billing.view': 'مشاهدة الاشتراك والمدفوعات',
    'billing.manage': 'الدفع وتغيير الباقة وإلغاء التجديد',
  };
  return labels[key] ?? key;
}

/** System roles keep their Arabic names; a company's own roles show the name it gave them. */
export function roleName(role: Pick<RoleView, 'key' | 'name' | 'is_system'>, t: Terms): string {
  if (!role.is_system) return role.name;
  const names: Record<string, string> = { owner: 'CRM Admin', admin: 'مسؤول', team_lead: t.team_lead, sales: 'Call Center', media_buyer: 'Media Buyer' };
  return names[role.key] ?? role.name;
}

export function roleHint(key: string, t: Terms): string | null {
  const hints: Record<string, string> = {
    owner: 'جميع الصلاحيات دائمًا ولا يمكن تغييرها.',
    admin: 'كل العمل اليومي على كل الفرق، دون الأدوار والاشتراك.',
    team_lead: `لوحة المتابعة وإدارة ${t.clients}.`,
    sales: `يعمل من تطبيق الجوال على ${t.clients}.`,
    media_buyer: `لوحة الميديا فقط: ${t.leads} و${t.bookings} و${t.visits} لكل ${t.unit} والتقرير الأسبوعي. حساب واحد للشركة.`,
  };
  return hints[key] ?? null;
}

/** Permissions grouped for the editor, unknown groups last so nothing the API sends is hidden. */
export function groupPermissions(catalogue: PermissionDef[]): { key: string; label: string; items: PermissionDef[] }[] {
  const known = GROUPS.map((g) => ({ ...g, items: catalogue.filter((p) => p.group === g.key) }));
  const rest = catalogue.filter((p) => !GROUPS.some((g) => g.key === p.group));
  return [...known, ...(rest.length ? [{ key: 'other', label: 'أخرى', items: rest }] : [])].filter((g) => g.items.length);
}

/**
 * A key for a new role from its Arabic name. The API wants lower-case Latin (a-z, 0-9, _), which nobody should
 * have to type: a Latin name is turned into one, anything else gets a short unique key.
 */
export function roleKeyFor(name: string, taken: string[], now = Date.now()): string {
  const latin = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '');
  let key = latin.length >= 2 ? latin.slice(0, 32) : `role_${now.toString(36)}`;
  if (taken.includes(key)) key = `${key.slice(0, 32)}_${now.toString(36).slice(-6)}`;
  return key;
}

/** What may change in the editor: never the owner, and never a permission the editor does not hold. */
export const canGrant = (permission: string, held: readonly string[]) => held.includes(permission);

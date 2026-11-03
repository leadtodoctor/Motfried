import '../../../../components/pages/saas.css';
import '../../../../components/pages/roles.css';
import { RolesView } from '../../../../components/pages/RolesView';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import type { PermissionDef, RoleView } from '../../../../lib/roles';
import { abilities, serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

const TITLE = 'الأدوار والصلاحيات';

/** The company's roles and what each may do (GET /api/roles, /api/permissions; PUT/POST/DELETE /api/roles). */
export default async function RolesPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('roles.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [roles, catalogue] = await Promise.all([serverGet<RoleView[]>('/roles'), serverGet<PermissionDef[]>('/permissions')]);
  if (!roles.ok) return <EmptyState title={TITLE} message={roles.message} />;
  if (!catalogue.ok) return <EmptyState title={TITLE} message={catalogue.message} />;

  return <RolesView terms={can.terms} initialRoles={roles.data} catalogue={catalogue.data} held={can.me.permissions} canManage={can.has('roles.manage') && can.canWrite} />;
}

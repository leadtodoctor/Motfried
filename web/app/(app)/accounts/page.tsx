import { AppDownloadCard } from '../../../components/pages/AppDownloadCard';
import '../../../components/pages/pages.css';
import { AccountsView } from '../../../components/pages/AccountsView';
import { UsagePanel, type UsageData } from '../../../components/pages/UsagePanel';
import '../../../components/pages/usage.css';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { RoleView } from '../../../lib/roles';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Membership } from '../../../lib/types';

export const dynamic = 'force-dynamic';

const TITLE = 'الحسابات والصلاحيات';

/** #/accounts in the original: the sales accounts, and (for whoever holds accounts.admin) every staff account. */
export default async function AccountsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('accounts.manage')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [members, usage, roles] = await Promise.all([
    serverGet<Membership[]>('/company-memberships'),
    serverGet<UsageData>('/company-usage'),
    can.has('roles.view') ? serverGet<RoleView[]>('/roles') : Promise.resolve(null),
  ]);
  if (!members.ok) return <EmptyState title={TITLE} message={members.message} />;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
    <AppDownloadCard companyId={can.me.company_id ?? ''} />
    {usage.ok && <UsagePanel data={usage.data} words={{ units: can.terms.units, campaigns: can.terms.campaigns }} />}
    <AccountsView
      terms={can.terms}
      initial={members.data}
      currentUserId={can.me.id}
      canAddSales={can.canWrite}
      canAdmin={can.has('accounts.admin')}
      canWrite={can.canWrite}
      customRoles={roles?.ok ? roles.data.filter((r) => !r.is_system).map((r) => ({ key: r.key, name: r.name })) : []}
    />
    </div>
  );
}

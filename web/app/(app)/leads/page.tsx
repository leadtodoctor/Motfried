import '../../../components/pages/pages.css';
import '../../../components/pages/saas.css';
import '../../../components/pages/leads.css';
import type { Rep } from '../../../components/pages/LeadForm';
import { LeadsView } from '../../../components/pages/LeadsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { EMPTY_FILTERS, leadQuery, type LeadCounts, type LeadPage } from '../../../lib/leads';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor, Membership, Service } from '../../../lib/types';
import type { LeadStatus as CompanyStatus } from '../../../lib/campaigns';

export const dynamic = 'force-dynamic';

/** #/leads in the original: every lead in the caller's reach, on /api/leads. */
export default async function LeadsPage() {
  const can = await abilities();
  if (!can) return null;
  const TITLE = `قائمة ${can.terms.clients}`;
  if (!can.has('dashboard.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [page, counts, doctors, members, services, statuses] = await Promise.all([
    serverGet<LeadPage>(`/leads${leadQuery(EMPTY_FILTERS)}`),
    serverGet<LeadCounts>(`/leads/counts`),
    serverGet<Doctor[]>('/doctors'),
    can.has('accounts.view') ? serverGet<Membership[]>('/company-memberships') : Promise.resolve(null),
    serverGet<Service[]>('/services'),
    serverGet<{ statuses: CompanyStatus[] }>('/lead-statuses'),
  ]);
  if (!page.ok) return <EmptyState title={TITLE} message={page.message} />;

  // who can be given a lead: active members other than the owner, by name
  const reps: Rep[] = (members?.ok ? members.data : [])
    .filter((m) => m.user && m.status === 'active' && m.role !== 'owner' && (m.user.status === 'active' || m.user.status === 'pending'))
    .map((m) => ({ user_id: m.user_id, name: m.user!.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  return (
    <LeadsView
      terms={can.terms}
      initialPage={page.data}
      initialCounts={counts.ok ? counts.data : { total: page.data.total, by_status: {}, unassigned_live: 0 }}
      doctors={doctors.ok ? doctors.data : []}
      reps={reps}
      services={services.ok ? services.data : []}
      statuses={statuses.ok ? statuses.data.statuses : []}
      canManage={can.has('leads.manage') && can.canWrite}
    />
  );
}

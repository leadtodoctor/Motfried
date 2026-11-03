import { PlatformCompaniesView, type CompanyFilter } from '../../../../components/pages/PlatformCompaniesView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { countByCompany, latestSubscriptionByCompany, type PlatformCompany, type PlatformMember, type PlatformSubscription } from '../../../../lib/platform';
import { serverGet } from '../../../../lib/server-api';
import type { IndustryTemplate } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

const FILTERS: CompanyFilter[] = ['all', 'lapsed', 'none', 'suspended'];

export default async function PlatformCompaniesPage({ searchParams }: { searchParams: { filter?: string } }) {
  const [companies, subs, members, industries] = await Promise.all([
    serverGet<PlatformCompany[]>('/companies'),
    serverGet<PlatformSubscription[]>('/subscriptions'),
    serverGet<PlatformMember[]>('/company-memberships'),
    serverGet<IndustryTemplate[]>('/industries'),
  ]);
  if (!companies.ok) return <EmptyState title="الشركات" message={companies.message} />;

  return (
    <PlatformCompaniesView
      initial={companies.data}
      latest={Object.fromEntries(latestSubscriptionByCompany(subs.ok ? subs.data : []))}
      members={Object.fromEntries(countByCompany(members.ok ? members.data.filter((m) => m.status === 'active') : []))}
      industries={Object.fromEntries((industries.ok ? industries.data : []).map((i) => [i.key, i.label]))}
      initialFilter={FILTERS.includes(searchParams.filter as CompanyFilter) ? (searchParams.filter as CompanyFilter) : 'all'}
    />
  );
}

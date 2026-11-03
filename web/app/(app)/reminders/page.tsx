import '../../../components/pages/pages.css';
import '../../../components/pages/saas.css';
import '../../../components/pages/leads.css';
import '../../../components/pages/worksheet.css';
import '../../../components/pages/bookings.css';
import '../../../components/pages/followups.css';
import { FollowupsView, type FollowupFilters, type FollowupLists } from '../../../components/pages/FollowupsView';
import type { Rep } from '../../../components/pages/LeadForm';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { cairoToday } from '../../../lib/bookings';
import { followupQuery, followupTabs, type FollowupItem } from '../../../lib/followups';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Membership } from '../../../lib/types';

export const dynamic = 'force-dynamic';

const nextDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/** #/reminders in the original: the reps' four follow-up lists on one board, on /api/followups. */
export default async function RemindersPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="المتابعات" message={NO_ACCESS} />;

  // today and tomorrow: the calls owed now, and tomorrow's that need covering if somebody is out
  const today = cairoToday();
  const filters: FollowupFilters = { from: today, to: nextDay(today), owner: '' };
  const tabs = followupTabs(can.terms);
  const [members, ...answers] = await Promise.all([
    can.has('accounts.view') ? serverGet<Membership[]>('/company-memberships') : Promise.resolve(null),
    ...tabs.map((tab) => serverGet<{ items: FollowupItem[] }>(`/followups${followupQuery(tab.kind, filters, tab.dated)}`)),
  ]);
  const failed = answers.find((a) => !a.ok);
  if (failed && !failed.ok) return <EmptyState title="المتابعات" message={failed.message} />;
  const lists = Object.fromEntries(tabs.map((tab, i) => [tab.kind, answers[i].ok ? answers[i].data.items : []])) as FollowupLists;

  const reps: Rep[] = (members?.ok ? members.data : [])
    .filter((m) => m.user && m.status === 'active' && m.role !== 'owner' && (m.user.status === 'active' || m.user.status === 'pending'))
    .map((m) => ({ user_id: m.user_id, name: m.user!.name, team_id: m.team_id }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  return <FollowupsView terms={can.terms} initial={lists} initialFilters={filters} reps={reps} canManage={can.has('leads.manage') && can.canWrite} />;
}

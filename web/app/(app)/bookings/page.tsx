import '../../../components/pages/pages.css';
import '../../../components/pages/saas.css';
import '../../../components/pages/leads.css';
import '../../../components/pages/worksheet.css';
import '../../../components/pages/bookings.css';
import { BookingsView } from '../../../components/pages/BookingsView';
import type { Rep } from '../../../components/pages/LeadForm';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { BookingList } from '../../../lib/bookings';
import { abilities, serverGet } from '../../../lib/server-api';
import type { Doctor, Membership } from '../../../lib/types';

export const dynamic = 'force-dynamic';

/** #/bookings in the original: every booking in the caller's reach with its reminder call, on /api/bookings. */
export default async function BookingsPage() {
  const can = await abilities();
  if (!can) return null;
  const TITLE = `${can.terms.bookings} والتذكيرات`;
  if (!can.has('dashboard.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [list, doctors, members] = await Promise.all([
    serverGet<BookingList>('/bookings'),
    serverGet<Doctor[]>('/doctors'),
    can.has('accounts.view') ? serverGet<Membership[]>('/company-memberships') : Promise.resolve(null),
  ]);
  if (!list.ok) return <EmptyState title={TITLE} message={list.message} />;

  // who can take a reminder call: active members other than the owner
  const reps: Rep[] = (members?.ok ? members.data : [])
    .filter((m) => m.user && m.status === 'active' && m.role !== 'owner' && (m.user.status === 'active' || m.user.status === 'pending'))
    .map((m) => ({ user_id: m.user_id, name: m.user!.name, team_id: m.team_id }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  return (
    <BookingsView
      terms={can.terms}
      initial={list.data}
      doctors={doctors.ok ? doctors.data : []}
      reps={reps}
      canManage={can.has('leads.manage') && can.canWrite}
    />
  );
}

import { PlatformMeetingsView } from '../../../../components/pages/PlatformMeetingsView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import type { PlatformMeeting } from '../../../../lib/meetings';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** مواعيد الاشتراك: meetings companies booked from their billing page, with their contacts. */
export default async function PlatformMeetingsPage() {
  const res = await serverGet<{ items: PlatformMeeting[] }>('/platform-admin/meetings');
  if (!res.ok) return <EmptyState title="مواعيد الاشتراك" message={res.message} />;
  return <PlatformMeetingsView initial={res.data.items} />;
}

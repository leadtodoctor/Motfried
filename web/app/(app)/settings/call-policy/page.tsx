import '../../../../components/pages/settings.css';
import '../../../../components/pages/call-policy.css';
import { CallPolicyView } from '../../../../components/pages/CallPolicyView';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import type { CallPolicySettings } from '../../../../lib/call-policy';
import { abilities, serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

const TITLE = 'سياسة المكالمات';

/** How this company's call centre chases leads: calls per day, days, hours, and what happens at the end. */
export default async function CallPolicyPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('settings.manage')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const policy = await serverGet<CallPolicySettings>('/settings/call-policy');
  if (!policy.ok) return <EmptyState title={TITLE} message={policy.message} />;

  return <CallPolicyView initial={policy.data} canWrite={can.canWrite} />;
}

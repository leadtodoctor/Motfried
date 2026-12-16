import { PlatformAssistantCreditsView } from '../../../../components/pages/PlatformAssistantCreditsView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** رصيد المساعد الذكي: charge requests to review, every company's balance, and the packs on sale. */
export default async function PlatformAssistantCreditsPage() {
  const res = await serverGet<Parameters<typeof PlatformAssistantCreditsView>[0]['initial']>('/platform-admin/assistant-credits');
  if (!res.ok) return <EmptyState title="رصيد المساعد الذكي" message={res.message} />;
  return <PlatformAssistantCreditsView initial={res.data} />;
}

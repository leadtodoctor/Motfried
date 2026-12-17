import '../../../../components/pages/billing.css';
import { PlatformPlansView } from '../../../../components/pages/PlatformPlansView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import type { Plan } from '../../../../lib/billing';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function PlatformPlansPage() {
  const plans = await serverGet<Plan[]>('/plans/available');
  if (!plans.ok) return <EmptyState title="الباقات والأسعار" message={plans.message} />;
  return <PlatformPlansView initial={plans.data} />;
}

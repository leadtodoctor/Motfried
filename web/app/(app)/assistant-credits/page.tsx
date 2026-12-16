import '../../../components/pages/saas.css';
import '../../../components/pages/billing.css';
import '../../../components/pages/assistant-credits.css';
import { AssistantCreditsView } from '../../../components/pages/AssistantCreditsView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { CreditSummary } from '../../../lib/assistant-credits';
import type { PaymentMethods } from '../../../lib/billing';
import { abilities, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

const TITLE = 'رصيد المساعد الذكي';

/** The company's balance of assistant requests, the packs on sale and its charge requests. */
export default async function AssistantCreditsPage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;
  const [summary, methods] = await Promise.all([serverGet<CreditSummary>('/assistant/credits'), serverGet<PaymentMethods>('/billing/payment-methods')]);
  if (!summary.ok) return <EmptyState title={TITLE} message={summary.message} />;
  return (
    <AssistantCreditsView
      initial={summary.data}
      methods={methods.ok ? methods.data : { instapay: null, stripe: null, paymob: null, support_whatsapp: null }}
      canManage={can.has('billing.manage')}
    />
  );
}

import '../../../components/pages/saas.css';
import '../../../components/pages/billing.css';
import '../../../components/pages/pricing.css';
import '../../../components/pages/assistant-credits.css';
import { BillingView } from '../../../components/pages/BillingView';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import type { ManualPaymentRequest, Payment, PaymentMethods, Plan, SubscriptionStatus } from '../../../lib/billing';
import { abilities, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

const TITLE = 'الاشتراك والدفع';

/** The company's subscription, plans, how to pay, and its payment history. Reachable while lapsed (billing class). */
export default async function BillingPage({
  searchParams,
}: {
  /** The provider's return URL says ?checkout=success|cancelled&provider=stripe|paymob; display only, never access. */
  searchParams?: { checkout?: string; provider?: string };
}) {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('billing.view')) return <EmptyState title={TITLE} message={NO_ACCESS} />;

  const [status, plans, requests, payments, methods] = await Promise.all([
    serverGet<SubscriptionStatus>('/subscriptions/status'),
    serverGet<Plan[]>('/plans/available'),
    serverGet<ManualPaymentRequest[]>('/billing/manual-requests'),
    serverGet<Payment[]>('/payments'),
    serverGet<PaymentMethods>('/billing/payment-methods'),
  ]);
  if (!status.ok) return <EmptyState title={TITLE} message={status.message} />;

  return (
    <BillingView
      status={status.data}
      plans={plans.ok ? plans.data.filter((p) => p.is_active && !p.is_trial) : []}
      requests={requests.ok ? requests.data : []}
      payments={payments.ok ? payments.data : []}
      methods={methods.ok ? methods.data : { instapay: null, stripe: null, paymob: null, support_whatsapp: null }}
      canManage={can.has('billing.manage')}
      loadErrors={[plans, requests, payments, methods].filter((r) => !r.ok).map((r) => (r.ok ? '' : r.message))}
      checkout={searchParams?.checkout}
      provider={searchParams?.provider}
    />
  );
}

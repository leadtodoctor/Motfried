import { PlatformPaymentsView } from '../../../../components/pages/PlatformPaymentsView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { formatMoney, type Payment, type Plan } from '../../../../lib/billing';
import type { PlatformCompany, PlatformPaymentRequest, PlatformSubscription } from '../../../../lib/platform';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function PlatformPaymentsPage() {
  const [requests, payments, companies, subs, plans] = await Promise.all([
    serverGet<PlatformPaymentRequest[]>('/billing/manual-requests'),
    serverGet<(Payment & { subscription_id: string })[]>('/payments'),
    serverGet<PlatformCompany[]>('/companies'),
    serverGet<PlatformSubscription[]>('/subscriptions'),
    serverGet<Plan[]>('/plans/available'),
  ]);
  if (!requests.ok) return <EmptyState title="مراجعة المدفوعات" message={requests.message} />;

  const companyOfSub = new Map((subs.ok ? subs.data : []).map((s) => [s.id, s.company_id]));
  return (
    <PlatformPaymentsView
      initialRequests={requests.data}
      payments={payments.ok ? payments.data : []}
      companyNames={Object.fromEntries((companies.ok ? companies.data : []).map((c) => [c.id, c.name]))}
      priceNames={Object.fromEntries((plans.ok ? plans.data : []).flatMap((p) => p.plan_prices.map((pp) => [pp.id, `${p.name} — ${pp.interval === 'year' ? 'سنوي' : 'شهري'}`])))}
      priceOptions={(plans.ok ? plans.data : []).flatMap((p) =>
        p.plan_prices
          .filter((pp) => pp.is_active)
          .map((pp) => ({ value: pp.id, label: `${p.name} — ${pp.interval === 'year' ? 'سنوي' : 'شهري'} (${formatMoney(pp.amount, pp.currency)})`, amount: pp.amount, currency: pp.currency, companyId: p.company_id ?? null })),
      )}
      paymentCompany={Object.fromEntries((payments.ok ? payments.data : []).map((p) => [p.id, companyOfSub.get(p.subscription_id) ?? '']).filter(([, c]) => c))}
    />
  );
}

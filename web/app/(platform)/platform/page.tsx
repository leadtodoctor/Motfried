import Link from 'next/link';
import { EmptyState } from '../../../components/ui/EmptyState';
import { formatDate, formatMoney } from '../../../lib/billing';
import {
  latestSubscriptionByCompany,
  type PlatformCompany,
  type PlatformPaymentRequest,
  type PlatformStats,
  type PlatformSubscription,
} from '../../../lib/platform';
import { serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** The platform at a glance, leading with what needs someone: payments to review, companies that cannot work. */
export default async function PlatformOverviewPage() {
  const [stats, companies, subs, pending] = await Promise.all([
    serverGet<PlatformStats>('/dashboard/stats'),
    serverGet<PlatformCompany[]>('/companies'),
    serverGet<PlatformSubscription[]>('/subscriptions'),
    serverGet<PlatformPaymentRequest[]>('/billing/manual-requests?status=pending_verification'),
  ]);
  if (!stats.ok) return <EmptyState title="نظرة عامة" message={stats.message} />;

  const s = stats.data;
  const nameOf = new Map((companies.ok ? companies.data : []).map((c) => [c.id, c.name]));
  const latest = latestSubscriptionByCompany(subs.ok ? subs.data : []);
  const lapsed = [...latest.values()].filter((x) => ['expired', 'past_due', 'unpaid', 'incomplete'].includes(x.status)).length;
  const noSub = (companies.ok ? companies.data : []).filter((c) => !latest.has(c.id)).length;
  const suspended = (companies.ok ? companies.data : []).filter((c) => c.status === 'suspended').length;
  const requests = pending.ok ? pending.data : [];

  const tiles = [
    { value: s.totalCompanies, label: 'الشركات', bar: 'var(--brand)' },
    { value: s.activeSubscriptions, label: 'اشتراكات فعّالة', bar: 'var(--good)' },
    { value: s.totalUsers, label: 'المستخدمين', bar: 'var(--violet)' },
    { value: formatMoney(s.totalRevenue, 'EGP'), label: 'إجمالي الإيرادات', bar: 'var(--teal)' },
  ];

  return (
    <div className="platform">
      <div className="page-head">
        <div>
          <h1>لوحة إدارة المنصة</h1>
          <p className="sub">كل الشركات، الاشتراكات والمدفوعات في مكان واحد — هذا غير لوحة أي شركة.</p>
        </div>
      </div>
      <section>
        <h3>بانتظار إجرائك</h3>
        <div className="attention-grid">
          <Link href="/platform/payments" className={`card attention${requests.length ? ' hot' : ''}`}>
            <span className="attention-value">{requests.length}</span>
            <span className="attention-label">{requests.length ? 'طلب دفع مستني مراجعة' : 'لا يوجد طلبات دفع مستنية'}</span>
            <span className="attention-go">{requests.length ? 'راجعها ←' : 'كل الطلبات ←'}</span>
          </Link>
          <Link href="/platform/companies?filter=lapsed" className={`card attention${lapsed ? ' warn' : ''}`}>
            <span className="attention-value">{lapsed}</span>
            <span className="attention-label">شركة اشتراكها منتهي أو متأخر</span>
            <span className="attention-go">الشركات ←</span>
          </Link>
          <Link href="/platform/companies?filter=none" className="card attention">
            <span className="attention-value">{noSub}</span>
            <span className="attention-label">شركة ليس لها اشتراك</span>
            <span className="attention-go">الشركات ←</span>
          </Link>
          {suspended > 0 && (
            <Link href="/platform/companies?filter=suspended" className="card attention">
              <span className="attention-value">{suspended}</span>
              <span className="attention-label">شركة متوقفة</span>
              <span className="attention-go">الشركات ←</span>
            </Link>
          )}
        </div>
      </section>

      <section>
        <h3>الأرقام</h3>
        <div className="tiles">
          {tiles.map((t) => (
            <div className="tile" key={t.label}>
              <div className="bar" style={{ background: t.bar }} />
              <div className="value">{t.value}</div>
              <div className="label">{t.label}</div>
            </div>
          ))}
        </div>
      </section>

      {requests.length > 0 && (
        <section>
          <div className="section-head">
            <h3>آخر طلبات الدفع</h3>
            <Link href="/platform/payments" className="link-btn">
              كل الطلبات
            </Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الشركة</th>
                  <th>المبلغ</th>
                  <th>رقم العملية</th>
                  <th>أُرسل</th>
                </tr>
              </thead>
              <tbody>
                {requests.slice(0, 5).map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/platform/companies/${r.company_id}`}>{nameOf.get(r.company_id) ?? '—'}</Link>
                    </td>
                    <td>{formatMoney(r.expected_amount, r.currency)}</td>
                    <td dir="ltr">{r.reference}</td>
                    <td>{formatDate(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

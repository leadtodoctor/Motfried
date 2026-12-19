import Link from 'next/link';
import { AssignPlanButton, CompanyExtendSubscription } from '../../../../../components/pages/CompanyExtendSubscription';
import { CompanyServicesEditor, DeleteCompanyButton, DeleteMemberButton, DeleteSubscriptionButton, EditCompanyButton, EditMemberButton, ViewAsLink } from '../../../../../components/pages/CompanyAdminActions';
import { CompanyStatusAction } from '../../../../../components/pages/CompanyStatusAction';
import { EmptyState } from '../../../../../components/ui/EmptyState';
import { formatDate, formatMoney, REQUEST_STATUS, type Plan } from '../../../../../lib/billing';
import { COMPANY_STATUS, ROLE_NAMES, SUBSCRIPTION_STATUS, type PlatformCompany, type PlatformMember, type PlatformPaymentRequest, type PlatformSubscription } from '../../../../../lib/platform';
import { serverGet } from '../../../../../lib/server-api';
import type { IndustryTemplate, Service } from '../../../../../lib/types';

export const dynamic = 'force-dynamic';

/** One company as the platform sees it: who works there, what it pays for, and its payment requests. */
export default async function PlatformCompanyPage({ params }: { params: { id: string } }) {
  const id = encodeURIComponent(params.id);
  const [company, members, subs, requests, plans, industries, services] = await Promise.all([
    serverGet<PlatformCompany>(`/companies/${id}`),
    serverGet<PlatformMember[]>(`/company-memberships?company_id=${id}`),
    serverGet<PlatformSubscription[]>(`/subscriptions?company_id=${id}`),
    serverGet<PlatformPaymentRequest[]>(`/billing/manual-requests?company_id=${id}`),
    serverGet<Plan[]>('/plans/available'),
    serverGet<IndustryTemplate[]>('/industries'),
    serverGet<Service[]>(`/services?company_id=${id}`),
  ]);
  if (!company.ok) return <EmptyState title="الشركة" message={company.message} />;

  const c = company.data;
  const st = COMPANY_STATUS[c.status] ?? COMPANY_STATUS.pending;
  const priceName = new Map((plans.ok ? plans.data : []).flatMap((p) => p.plan_prices.map((pp) => [pp.id, `${p.name} — ${formatMoney(pp.amount, pp.currency)}`] as const)));
  const industry = (industries.ok ? industries.data : []).find((i) => i.key === c.industry)?.label ?? c.industry;
  const people = (members.ok ? members.data : []).filter((m) => m.user);
  const subscriptions = (subs.ok ? subs.data : []).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const planOptions = (plans.ok ? plans.data : []).flatMap((p) => p.plan_prices.filter((pp) => pp.is_active).map((pp) => ({ value: pp.id, label: `${p.name} — ${formatMoney(pp.amount, pp.currency)}`, companyId: p.company_id ?? null })));
  const current = subscriptions[0];
  const daysLeft = current?.current_period_end ? Math.ceil((new Date(current.current_period_end).getTime() - Date.now()) / 86_400_000) : null;
  const reqs = (requests.ok ? requests.data : []).sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <div className="platform">
      <Link href="/platform/companies" className="link-btn back-link">
        → كل الشركات
      </Link>
      <div className="card company-head">
        <div>
          <h3 className="company-title">{c.name}</h3>
          <div className="cell-sub">
            {industry}
            {c.address ? ` · ${c.address}` : ''}
          </div>
          {(c.phone_whatsapp || c.phone_telephone) && (
            <div className="cell-sub" dir="ltr" style={{ textAlign: 'end' }}>
              {[c.phone_whatsapp, c.phone_telephone].filter(Boolean).join(' · ')}
            </div>
          )}
          <div className="cell-sub">سُجِّلت {formatDate(c.created_at)}</div>
        </div>
        <div className="company-head-side">
          <span className={`badge tone-${st.tone}`}>{st.label}</span>
          <CompanyStatusAction id={c.id} name={c.name} status={c.status} />
          <ViewAsLink id={c.id} />
          <EditCompanyButton id={c.id} name={c.name} address={c.address ?? null} phone_whatsapp={c.phone_whatsapp ?? null} phone_telephone={c.phone_telephone ?? null} />
          <DeleteCompanyButton id={c.id} name={c.name} />
        </div>
      </div>

      <section>
        <div className="section-head">
          <h3>الاشتراكات</h3>
          <div className="row-actions">
            <AssignPlanButton companyId={c.id} companyName={c.name} planOptions={planOptions} currentPlanId={current?.plan_price_id} />
            <CompanyExtendSubscription
              companyId={c.id}
              companyName={c.name}
              hasSubscription={subscriptions.length > 0}
              openEnded={current?.status === 'active' && !current?.current_period_end}
              planOptions={planOptions}
            />
          </div>
        </div>
        {current && (
          <p className="hint">
            الباقة الحالية: {priceName.get(current.plan_price_id) ?? '—'}
            {daysLeft == null ? ' · بلا تاريخ انتهاء' : daysLeft > 0 ? ` · المدة المتبقية: ${daysLeft} يوم (حتى ${formatDate(current.current_period_end)})` : ` · انتهت في ${formatDate(current.current_period_end)}`}
          </p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الباقة</th>
                <th>الحالة</th>
                <th>حتى</th>
                <th>بدأ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {subscriptions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-row">
                    الشركة ليس لها اشتراك
                  </td>
                </tr>
              ) : (
                subscriptions.map((s) => {
                  const ss = SUBSCRIPTION_STATUS[s.status];
                  return (
                    <tr key={s.id}>
                      <td>{priceName.get(s.plan_price_id) ?? '—'}</td>
                      <td>{ss ? <span className={`badge tone-${ss.tone}`}>{ss.label}</span> : s.status}</td>
                      <td>{formatDate(s.current_period_end)}{s.cancel_at_period_end ? ' (التجديد ملغي)' : ''}</td>
                      <td>{formatDate(s.created_at)}</td>
                      <td><DeleteSubscriptionButton id={s.id} /></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <CompanyServicesEditor companyId={c.id} initial={services.ok ? services.data : []} />

      <section>
        <h3>الموظفين ({people.length})</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الهاتف</th>
                <th>البريد الإلكتروني</th>
                <th>الدور</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {people.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-row">
                    لا يوجد موظفين
                  </td>
                </tr>
              ) : (
                people.map((m) => (
                  <tr key={m.id} className={m.status !== 'active' || m.user!.status === 'inactive' ? 'inactive-row' : undefined}>
                    <td>{m.user!.name}</td>
                    <td>{m.user!.phone ? <span dir="ltr">{m.user!.phone}</span> : '—'}</td>
                    <td dir="ltr" style={{ textAlign: 'end' }}>
                      {m.user!.email}
                    </td>
                    <td>{ROLE_NAMES[m.role] ?? m.role}</td>
                    <td className="row-actions">
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <EditMemberButton userId={m.user!.id} user={m.user!} isSetter={m.role === 'sales'} />
                        {/* the CRM Admin goes only with the whole company («مسح الشركة نهائيًا») */}
                        {m.role === 'owner' ? (
                          <span className="hint" title="يُحذف الـ CRM Admin فقط بحذف الشركة كلها">يُحذف مع الشركة</span>
                        ) : (
                          <DeleteMemberButton userId={m.user!.id} name={m.user!.name} />
                        )}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h3>طلبات الدفع</h3>
          <Link href="/platform/payments" className="link-btn">
            مراجعة المدفوعات
          </Link>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>أُرسل</th>
                <th>الباقة</th>
                <th>رقم العملية</th>
                <th>الحالة</th>
                <th>ملاحظة المراجعة</th>
              </tr>
            </thead>
            <tbody>
              {reqs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-row">
                    لا يوجد طلبات دفع
                  </td>
                </tr>
              ) : (
                reqs.map((r) => {
                  const rs = REQUEST_STATUS[r.status];
                  return (
                    <tr key={r.id}>
                      <td>{formatDate(r.created_at)}</td>
                      <td>{priceName.get(r.plan_price_id) ?? '—'}</td>
                      <td dir="ltr">{r.reference}</td>
                      <td>{rs ? <span className={`badge tone-${rs.tone}`}>{rs.label}</span> : r.status}</td>
                      <td>{r.review_note || '—'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

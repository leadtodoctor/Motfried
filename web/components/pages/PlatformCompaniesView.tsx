'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { formatDate } from '../../lib/billing';
import { ApiError, apiRequest } from '../../lib/http';
import { COMPANY_STATUS, SUBSCRIPTION_STATUS, type PlatformCompany, type PlatformSubscription } from '../../lib/platform';
import { useDialogs } from '../ui/useDialogs';
import { AssignPlanButton, type PlanOption } from './CompanyExtendSubscription';
import { useToasts } from '../ui/useToasts';

export type CompanyFilter = 'all' | 'lapsed' | 'none' | 'suspended';
const LAPSED: PlatformSubscription['status'][] = ['expired', 'past_due', 'unpaid', 'incomplete'];

const FILTERS: { key: CompanyFilter; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'lapsed', label: 'اشتراك منتهي أو متأخر' },
  { key: 'none', label: 'دون اشتراك' },
  { key: 'suspended', label: 'متوقفة' },
];

const fold = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

/** Every company on the platform with its state, subscription and size; suspend or bring one back. */
export function PlatformCompaniesView({
  initial,
  latest,
  members,
  industries,
  planOptions,
  planNames,
  initialFilter,
}: {
  initial: PlatformCompany[];
  /** Each company's latest subscription, by company id. */
  latest: Record<string, PlatformSubscription>;
  /** Active members per company id. */
  members: Record<string, number>;
  industries: Record<string, string>;
  /** Active plan prices the admin can assign by hand. */
  planOptions: PlanOption[];
  /** Plan name by plan price id. */
  planNames: Record<string, string>;
  initialFilter: CompanyFilter;
}) {
  const [companies, setCompanies] = useState(initial);
  const [filter, setFilter] = useState<CompanyFilter>(initialFilter);
  const [q, setQ] = useState('');
  const { toast, toasts } = useToasts();
  const { confirmDialog, dialog } = useDialogs();

  const shown = useMemo(() => {
    const needle = fold(q.trim());
    return companies
      .filter((c) => {
        const sub = latest[c.id];
        if (filter === 'lapsed') return !!sub && LAPSED.includes(sub.status);
        if (filter === 'none') return !sub;
        if (filter === 'suspended') return c.status === 'suspended';
        return true;
      })
      .filter((c) => !needle || fold(`${c.name} ${c.phone_whatsapp ?? ''} ${c.phone_telephone ?? ''}`).includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [companies, filter, q, latest]);

  async function setStatus(c: PlatformCompany, status: 'active' | 'suspended') {
    const suspend = status === 'suspended';
    const ok = await confirmDialog(suspend ? `إيقاف ${c.name}` : `تفعيل ${c.name}`, {
      sub: suspend
        ? 'سيتوقف عمل جميع موظفي الشركة فورًا حتى لو كان الاشتراك مدفوعًا. تبقى بياناتهم محفوظة ويمكنك إعادتها في أي وقت.'
        : 'الشركة ستعود تشتغل حسب اشتراكها.',
      confirmLabel: suspend ? 'أوقف' : 'فعّل',
      danger: suspend,
    });
    if (!ok) return;
    try {
      const next = await apiRequest<PlatformCompany>(`/companies/${c.id}`, { method: 'PATCH', body: { status } });
      setCompanies((list) => list.map((x) => (x.id === c.id ? { ...x, status: next.status } : x)));
      toast(suspend ? `أُوقفت ${c.name}` : `فُعِّلت ${c.name}`, 'good');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  return (
    <section>
      <div className="section-head">
        <h3>الشركات</h3>
        <div className="row-actions">
          <span className="hint" style={{ margin: 0 }}>
            {shown.length} من {companies.length}
          </span>
          <AssignPlanButton
            companies={[...companies].sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((c) => ({ value: c.id, label: c.name }))}
            planOptions={planOptions}
          />
        </div>
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <label htmlFor="company-search" className="sr-only">
          ابحث عن شركة
        </label>
        <input id="company-search" type="search" placeholder="ابحث بالاسم أو الهاتف" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 0, flex: '1 1 220px', maxWidth: 360 }} />
        <div className="section-tabs" role="tablist" aria-label="فلتر الشركات" style={{ margin: 0 }}>
          {FILTERS.map((f) => (
            <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>الشركة</th>
              <th>الحالة</th>
              <th>الاشتراك</th>
              <th>الموظفين</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={5} className="empty-row">
                  {q ? 'لا يوجد شركة بهذا الاسم' : 'لا يوجد شركات هنا'}
                </td>
              </tr>
            ) : (
              shown.map((c) => {
                const st = COMPANY_STATUS[c.status] ?? COMPANY_STATUS.pending;
                const sub = latest[c.id];
                const ss = sub ? SUBSCRIPTION_STATUS[sub.status] : null;
                return (
                  <tr key={c.id} className={c.status === 'suspended' ? 'inactive-row' : undefined}>
                    <td>
                      <Link href={`/platform/companies/${c.id}`} className="company-link">
                        {c.name}
                      </Link>
                      <div className="cell-sub">{industries[c.industry] ?? c.industry}</div>
                    </td>
                    <td>
                      <span className={`badge tone-${st.tone}`}>{st.label}</span>
                    </td>
                    <td>
                      {ss ? <span className={`badge tone-${ss.tone}`}>{ss.label}</span> : <span className="badge tone-muted">لا يوجد</span>}
                      {sub && planNames[sub.plan_price_id] && <div className="cell-sub">{planNames[sub.plan_price_id]}</div>}
                      {sub?.current_period_end && <div className="cell-sub">حتى {formatDate(sub.current_period_end)}</div>}
                    </td>
                    <td>{members[c.id] ?? 0}</td>
                    <td>
                      <div className="row-actions">
                        <Link href={`/platform/companies/${c.id}`} className="link-btn">
                          التفاصيل
                        </Link>
                        {c.status === 'suspended' ? (
                          <button type="button" onClick={() => setStatus(c, 'active')}>
                            فعّل
                          </button>
                        ) : (
                          <button type="button" className="danger" onClick={() => setStatus(c, 'suspended')}>
                            أوقف
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {dialog}
      {toasts}
    </section>
  );
}

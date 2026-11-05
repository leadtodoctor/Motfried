import Link from 'next/link';
import { EmptyState, NO_ACCESS } from '../../../components/ui/EmptyState';
import { cairoToday, splitWall } from '../../../lib/bookings';
import { reasonLabel, type FollowupItem } from '../../../lib/followups';
import { abilities, serverGet } from '../../../lib/server-api';

export const dynamic = 'force-dynamic';

/** المتابعات المتأخرة: every follow-up whose time has passed and whose client is still waiting, oldest first. */
export default async function OverduePage() {
  const can = await abilities();
  if (!can) return null;
  if (!can.has('dashboard.view')) return <EmptyState title="المتابعات المتأخرة" message={NO_ACCESS} />;
  const res = await serverGet<{ items: FollowupItem[] }>(`/followups?kind=scheduled&from=2020-01-01&to=${cairoToday()}`);
  if (!res.ok) return <EmptyState title="المتابعات المتأخرة" message={res.message} />;
  const items = res.data.items.filter((i) => i.overdue).sort((a, b) => String(a.at).localeCompare(String(b.at)));

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 16, borderColor: items.length ? 'var(--critical)' : undefined }}>
        <h3 style={{ margin: 0 }}>{items.length} متابعة متأخرة</h3>
        <p className="hint" style={{ margin: '4px 0 0' }}>{items.length ? `${can.terms.clients} مستنيين اتصال دلوقتي.` : 'كل المتابعات في ميعادها.'}</p>
      </div>
      {items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الميعاد</th><th>{can.terms.client}</th><th>الموبايل</th><th>السبب</th><th>الموظف</th><th /></tr></thead>
            <tbody>
              {items.map((i) => {
                const w = splitWall(i.at);
                return (
                  <tr key={`${i.id}-${i.lead_id}`}>
                    <td className="nowrap">{w.date} · {w.time}</td>
                    <td><Link href={`/leads/${i.lead_id}`}>{i.lead_name}</Link></td>
                    <td dir="ltr" className="nowrap">{i.lead_phone}</td>
                    <td className="hint">{reasonLabel(i.reason, can.terms)}</td>
                    <td>{i.rep_name}</td>
                    <td className="nowrap">
                      <a className="btn primary" href={`tel:${i.lead_phone}`}>اتصال</a>{' '}
                      <a className="btn" href={`https://wa.me/${i.lead_phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">واتساب</a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

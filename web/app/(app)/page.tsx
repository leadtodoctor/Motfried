import Link from 'next/link';
import { AppDownloadCard } from '../../components/pages/AppDownloadCard';
import { OverviewTiles } from '../../components/pages/OverviewTiles';
import { OverviewBoard } from '../../components/pages/OverviewBoard';
import '../../components/pages/overview.css';
import { redirect } from 'next/navigation';
import { billingOnly } from '../../lib/me';
import { cairoToday, splitWall, type BookingList } from '../../lib/bookings';
import type { FollowupItem } from '../../lib/followups';
import { abilities, getSession, serverGet } from '../../lib/server-api';

export const dynamic = 'force-dynamic';

interface Step { key: string; label: string; required: boolean; done: boolean; detail: string; warn?: string | null }
interface Onboarding { doctors: { doctorId: number; doctorName: string; steps: Step[]; missingCount: number; complete: boolean }[] }

interface Stats {
  totalLeads?: number;
  newLeadsToday?: number;
  totalContacts?: number;
  totalCalls?: number;
  answeredCalls?: number;
  callsToday?: number;
  answeredToday?: number;
  totalTasks?: number;
}

export default async function OverviewPage() {
  const session = await getSession();
  if (session.kind === 'user' && billingOnly(session.me)) redirect('/billing');
  const ab = await abilities();
  const today = cairoToday();
  const [stats, late, bookings, onboarding] = await Promise.all([
    serverGet<Stats>('/dashboard/stats'),
    serverGet<{ items: FollowupItem[] }>(`/followups?kind=scheduled&from=2020-01-01&to=${today}`),
    serverGet<BookingList>(`/bookings?from=${today}&to=${today}`),
    ab?.has('doctors.manage') ? serverGet<Onboarding>('/onboarding') : Promise.resolve(null),
  ]);
  const s = stats.ok ? stats.data : {};
  const overdue = late.ok ? late.data.items.filter((i) => i.overdue) : [];
  const todays = bookings.ok ? bookings.data.bookings : [];
  const t = ab?.terms;
  const incomplete = onboarding?.ok ? onboarding.data.doctors.filter((d) => !d.complete) : [];

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div className="page-head">
        <div>
          <h1>لوحة المؤشرات العامة</h1>
          <p className="sub">ملخص اليوم: {t?.clients ?? 'العملاء'}، المكالمات، {t?.bookings ?? 'الحجوزات'} والمتابعات المتأخرة.</p>
        </div>
        <div className="actions">
          <span className="live">بث حي</span>
          <Link className="btn" href="/leads">إضافة {t?.client ?? 'عميل'}</Link>
          <Link className="btn primary" href="/bookings">{t?.bookings ?? 'الحجوزات'}</Link>
        </div>
      </div>
      {!stats.ok && <p className="hint" role="alert">{stats.message}</p>}
      {ab?.has('accounts.manage') && <AppDownloadCard companyId={ab?.me.company_id ?? ''} />}

      {incomplete.length > 0 && (
        <section className="card" style={{ padding: 16 }}>
          <div className="section-head">
            <h3>تجهيز {t?.units ?? 'الأطباء'}</h3>
            <Link href="/doctors" className="hint">فتح الصفحة ←</Link>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {incomplete.map((d) => (
              <div key={d.doctorId} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <b style={{ minWidth: 140 }}>{d.doctorName}</b>
                {d.steps.map((st) => (
                  <span key={st.key} className="badge" title={st.detail} style={{ color: st.done ? 'var(--good)' : st.required ? 'var(--critical)' : 'var(--warning)' }}>
                    {st.done ? '✓' : '○'} {st.label}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      <OverviewTiles
        words={{ clients: t?.clients ?? 'العملاء', client: t?.client ?? 'العميل', bookings: t?.bookings ?? 'الحجوزات' }}
        totalLeads={s.totalLeads ?? 0}
        newLeadsToday={s.newLeadsToday ?? 0}
        totalContacts={s.totalContacts ?? 0}
        totalCalls={s.callsToday ?? 0}
        answeredCalls={s.answeredToday ?? 0}
        bookings={todays.map((b) => ({ id: b.id, leadId: b.lead_id, name: b.case_name || b.lead_name, doctor: b.doctor_name, service: b.service_name, time: splitWall(b.scheduled_for).time }))}
        late={overdue.map((i) => ({ key: `${i.id}-${i.lead_id}`, leadId: i.lead_id, name: i.lead_name, phone: i.lead_phone, rep: i.rep_name, doctor: i.doctor_name }))}
      />

      {ab?.has('dashboard.view') && <OverviewBoard canManage={ab.has('leads.manage')} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <section className="card" style={{ padding: 16 }}>
          <div className="section-head">
            <h3>{`${t?.bookings ?? 'الحجوزات'} اليوم`}</h3>
            <Link href="/bookings" className="hint">كل الحجوزات ←</Link>
          </div>
          {todays.length === 0 ? (
            <p className="hint">لا توجد حجوزات اليوم.</p>
          ) : (
            <table>
              <tbody>
                {todays.slice(0, 8).map((b) => (
                  <tr key={b.id}>
                    <td className="nowrap" dir="ltr">{splitWall(b.scheduled_for).time}</td>
                    <td><Link href={`/leads/${b.lead_id}`}>{b.lead_name}</Link></td>
                    <td className="hint">{b.doctor_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card" style={{ padding: 16 }}>
          <div className="section-head">
            <h3>متابعات متأخرة</h3>
            <Link href="/overdue" className="hint">الكل ←</Link>
          </div>
          {overdue.length === 0 ? (
            <p className="hint">لا توجد متابعات متأخرة.</p>
          ) : (
            <table>
              <tbody>
                {overdue.slice(0, 8).map((i) => (
                  <tr key={`${i.id}-${i.lead_id}`}>
                    <td><Link href={`/leads/${i.lead_id}`}>{i.lead_name}</Link></td>
                    <td className="nowrap" dir="ltr">{i.lead_phone}</td>
                    <td className="hint">{i.rep_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}

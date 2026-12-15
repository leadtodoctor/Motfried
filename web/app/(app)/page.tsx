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

const ROWS = 8;
const num = (n: number) => n.toLocaleString('ar-EG');

const BOOKING_STATUS: Record<string, { label: string; tone: string }> = {
  scheduled: { label: 'بانتظار الموعد', tone: 'warn' },
  examined: { label: 'تم الكشف', tone: 'good' },
  no_show: { label: 'لم يحضر', tone: 'bad' },
  cancelled: { label: 'ملغي', tone: 'muted' },
};

/** "متأخرة منذ يومين" from the follow-up's due wall time and Cairo's today. */
function lateBy(at: string | null | undefined, today: string): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(at ?? ''));
  if (!d) return 'متأخرة';
  const [y, m, dd] = today.split('-').map(Number);
  const days = Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(+d[1], +d[2] - 1, +d[3])) / 86400000);
  if (days <= 0) return 'اليوم';
  if (days === 1) return 'منذ يوم';
  if (days === 2) return 'منذ يومين';
  if (days <= 10) return `منذ ${num(days)} أيام`;
  return `منذ ${num(days)} يومًا`;
}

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
  const [stats, late, bookings] = await Promise.all([
    serverGet<Stats>('/dashboard/stats'),
    serverGet<{ items: FollowupItem[] }>(`/followups?kind=scheduled&from=2020-01-01&to=${today}`),
    serverGet<BookingList>(`/bookings?from=${today}&to=${today}`),
  ]);
  const s = stats.ok ? stats.data : {};
  const overdue = late.ok ? late.data.items.filter((i) => i.overdue) : [];
  const todays = bookings.ok ? bookings.data.bookings : [];
  const t = ab?.terms;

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

      <div className="ov-pair">
        <section className="card ov-panel">
          <div className="ov-panel-head">
            <h3>{`${t?.bookings ?? 'الحجوزات'} اليوم`} <span className="pill muted">{todays.length}</span></h3>
            <Link href="/bookings" className="ov-more">عرض الكل ←</Link>
          </div>
          {todays.length === 0 ? (
            <p className="ov-empty">لا توجد حجوزات اليوم.</p>
          ) : (
            <div className="ov-tbl-wrap">
              <table className="ov-tbl">
                <thead>
                  <tr>
                    <th className="nowrap">الموعد</th>
                    <th>الاسم</th>
                    <th>الطبيب</th>
                    <th>الخدمة</th>
                    <th className="nowrap">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {todays.slice(0, ROWS).map((b) => {
                    const st = BOOKING_STATUS[b.status] ?? BOOKING_STATUS.scheduled;
                    return (
                      <tr key={b.id}>
                        <td className="nowrap"><span className="ov-time">{splitWall(b.scheduled_for).time}</span></td>
                        <td><Link href={`/leads/${b.lead_id}`}>{b.case_name || b.lead_name}</Link></td>
                        <td className="ov-sub">{b.doctor_name || '—'}</td>
                        <td className="ov-sub">{b.service_name || '—'}</td>
                        <td className="nowrap"><span className={`pill ${st.tone}`}>{b.status === 'examined' ? (t?.status_examined ?? st.label) : b.status === 'no_show' ? (t?.status_no_show ?? st.label) : st.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {todays.length > ROWS && <Link href="/bookings" className="ov-rest">و{num(todays.length - ROWS)} غيرها، عرض الكل ←</Link>}
        </section>

        <section className="card ov-panel">
          <div className="ov-panel-head">
            <h3>متابعات متأخرة <span className={`pill ${overdue.length ? 'bad' : 'good'}`}>{overdue.length}</span></h3>
            <Link href="/overdue" className="ov-more">عرض الكل ←</Link>
          </div>
          {overdue.length === 0 ? (
            <p className="ov-empty">لا توجد متابعات متأخرة، جميعها في موعدها.</p>
          ) : (
            <div className="ov-tbl-wrap">
              <table className="ov-tbl">
                <thead>
                  <tr>
                    <th>الاسم</th>
                    <th className="nowrap">الهاتف</th>
                    <th className="nowrap">التأخير</th>
                    <th>المسؤول</th>
                  </tr>
                </thead>
                <tbody>
                  {overdue.slice(0, ROWS).map((i) => (
                    <tr key={`${i.id}-${i.lead_id}`}>
                      <td><Link href={`/leads/${i.lead_id}`}>{i.lead_name}</Link></td>
                      <td className="nowrap"><a className="ov-phone" href={`tel:${i.lead_phone}`} dir="ltr">{i.lead_phone}</a></td>
                      <td className="nowrap"><span className="pill bad">{lateBy(i.at, today)}</span></td>
                      <td className="ov-sub">{i.rep_name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {overdue.length > ROWS && <Link href="/overdue" className="ov-rest">و{num(overdue.length - ROWS)} غيرها، عرض الكل ←</Link>}
        </section>
      </div>
    </div>
  );
}

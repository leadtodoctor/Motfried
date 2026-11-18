import Link from 'next/link';
import { AppDownloadCard } from '../../components/pages/AppDownloadCard';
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
  totalContacts?: number;
  totalCalls?: number;
  answeredCalls?: number;
  totalTasks?: number;
}

const num = (n: number | undefined) => (n ?? 0).toLocaleString('en-US');

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="tile">
      <span className="bar" style={{ background: tone || 'var(--brand)' }} />
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="pct">{hint}</div>}
    </div>
  );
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
  const answerRate = s.totalCalls ? Math.round(((s.answeredCalls ?? 0) / s.totalCalls) * 100) : 0;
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
            <Link href="/doctors" className="hint">افتح الصفحة ←</Link>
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

      <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <Kpi label={`إجمالي ${t?.clients ?? 'العملاء'}`} value={num(s.totalLeads)} hint={`${num(s.totalContacts)} جهة اتصال`} />
        <Kpi label="المكالمات" value={num(s.totalCalls)} hint={`${num(s.answeredCalls)} اتردّ عليها`} tone="var(--teal)" />
        <Kpi label="نسبة الرد" value={`${answerRate}%`} hint="من إجمالي المكالمات" tone="var(--good)" />
        <Kpi label={`${t?.bookings ?? 'الحجوزات'} اليوم`} value={num(todays.length)} tone="var(--violet)" />
        <Kpi label="متابعات متأخرة" value={num(overdue.length)} hint={overdue.length ? 'تحتاج إلى اتصال الآن' : 'لا يوجد تأخير'} tone={overdue.length ? 'var(--critical)' : 'var(--good)'} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <section className="card" style={{ padding: 16 }}>
          <div className="section-head">
            <h3>{`${t?.bookings ?? 'الحجوزات'} اليوم`}</h3>
            <Link href="/bookings" className="hint">كل الحجوزات ←</Link>
          </div>
          {todays.length === 0 ? (
            <p className="hint">لا يوجد حجوزات اليوم.</p>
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
            <p className="hint">كله في ميعاده.</p>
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

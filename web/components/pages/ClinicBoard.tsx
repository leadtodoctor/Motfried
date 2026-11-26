'use client';

import { useMemo, useState } from 'react';
import { DoctorCampaigns, type DoctorCampaignRow } from './DoctorCampaigns';

export interface ClinicEvent { kind: string; detail: any; at: string | null; byName: string | null }
export interface ClinicBooking {
  id: number; state: string; status: string; scheduledFor: string; leadName: string | null; caseName?: string | null; leadPhone: string | null; whatsappPhone?: string | null;
  serviceName: string | null; notes?: string | null; bookedByName: string | null; bookedAt?: string | null; campaignName?: string | null; fromCases?: boolean; events: ClinicEvent[];
}
export interface ClinicLead {
  id: number; name: string | null; phone: string | null; arrivedOn: string; serviceName: string | null; result: string;
  booking: { id: number; scheduledFor: string; state: string } | null;
}
export interface ClinicData {
  clinic: { name: string; city: string | null };
  today: string;
  generatedAt: string;
  leadDays?: number;
  leads?: ClinicLead[];
  bookings: ClinicBooking[];
  /** Each campaign's leads for this clinic and what became of them. */
  campaigns?: DoctorCampaignRow[];
}

/** A booking's state in the clinic's words, and its colour. */
export const STATES: Record<string, { label: string; tone: string }> = {
  pending: { label: 'مستني تأكيد', tone: 'amber' },
  confirmed: { label: 'مؤكد', tone: 'green' },
  moved: { label: 'اتأجل لميعاد جديد', tone: 'violet' },
  unreached: { label: 'مردّش على التذكير', tone: 'slate' },
  overdue: { label: 'ميعاده عدّى من غير نتيجة', tone: 'red' },
  attended: { label: 'حضر وكشف', tone: 'teal' },
  no_show: { label: 'مجاش', tone: 'red' },
  cancelled: { label: 'ملغي', tone: 'slate' },
};
/** What became of a lead, in the clinic's words. */
const RESULTS: Record<string, { label: string; tone: string }> = {
  attended: { label: 'حضر وكشف', tone: 'teal' },
  booked: { label: 'حاجز', tone: 'green' },
  overdue: { label: 'ميعاده عدّى', tone: 'red' },
  no_show: { label: 'حجز ومجاش', tone: 'red' },
  following: { label: 'مهتم - بنتابع معاه', tone: 'amber' },
  trying: { label: 'بنحاول نوصله', tone: 'blue' },
  unreachable: { label: 'مردّش', tone: 'slate' },
  not_interested: { label: 'مش مهتم', tone: 'slate' },
};
const GROUPS: { key: string; label: string; of: string[] }[] = [
  { key: 'all', label: 'الكل', of: [] },
  { key: 'booked', label: 'حجزوا', of: ['booked', 'attended', 'no_show', 'overdue'] },
  { key: 'attended', label: 'حضروا', of: ['attended'] },
  { key: 'no_show', label: 'مجوش', of: ['no_show'] },
  { key: 'open', label: 'بنتابع معاهم', of: ['following', 'trying'] },
  { key: 'lost', label: 'مش مهتمين / مردّوش', of: ['not_interested', 'unreachable'] },
];
type Period = '7' | '30' | 'month' | 'all';
const PERIODS: [Period, string][] = [['7', 'آخر ٧ أيام'], ['30', 'آخر ٣٠ يوم'], ['month', 'الشهر ده'], ['all', 'كل الفترة']];

const DAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const dayOf = (s: string) => String(s).slice(0, 10);
function addDays(day: string, n: number) { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dayTitle = (day: string) => { const d = new Date(`${day}T12:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const shortDay = (day: string) => { const d = new Date(`${day}T12:00:00Z`); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
function clock(s: string | null | undefined) {
  const t = String(s ?? '').slice(11, 16);
  if (!/^\d\d:\d\d$/.test(t)) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}
const wa = (p: string) => `https://wa.me/${p.replace(/\D/g, '').replace(/^0/, '20')}`;
const digits = (s: string) => s.replace(/\D/g, '');
const PAGE = 60;

/**
 * صفحة العيادة: what the campaign brought this clinic. The period's numbers, the bookings coming up, and every lead that
 * arrived with what became of it. The same page in the dashboard (صفحات العيادات) and behind the clinic's password.
 */
export function ClinicBoard({ data, onRefresh, busy }: { data: ClinicData; onRefresh?: () => void; busy?: boolean }) {
  const [period, setPeriod] = useState<Period>('30');
  const [group, setGroup] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const today = data.today;
  const leads = data.leads ?? [];

  const since = period === '7' ? addDays(today, -6) : period === '30' ? addDays(today, -29) : period === 'month' ? `${today.slice(0, 7)}-01` : '0000-00-00';
  const inPeriod = useMemo(() => leads.filter((l) => l.arrivedOn >= since), [leads, since]);
  const count = (of: string[]) => (of.length ? inPeriod.filter((l) => of.includes(l.result)).length : inPeriod.length);

  const upcoming = useMemo(
    () => data.bookings.filter((b) => !b.fromCases && dayOf(b.scheduledFor) >= today && b.state !== 'cancelled').sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor)),
    [data.bookings, today],
  );

  const term = q.trim().toLowerCase();
  const of = GROUPS.find((g) => g.key === group)?.of ?? [];
  const shown = inPeriod.filter((l) => (!of.length || of.includes(l.result)) && (!term || (l.name ?? '').toLowerCase().includes(term) || (digits(term).length >= 3 && digits(l.phone ?? '').includes(digits(term)))));
  const pick = (fn: () => void) => { fn(); setLimit(PAGE); };

  return (
    <div className="cr" dir="rtl">
      <header className="cr-head">
        <div>
          <h2>{data.clinic.name}</h2>
          <p>نتيجة الحملة{data.clinic.city ? ` · ${data.clinic.city}` : ''}</p>
        </div>
        <div className="cr-sync">
          <span>آخر تحديث {clock(new Date(data.generatedAt).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }))}</span>
          {onRefresh && <button type="button" className="cr-btn" onClick={onRefresh} disabled={busy}>{busy ? 'بيحدّث…' : 'تحديث'}</button>}
        </div>
      </header>

      <div className="cr-periods" role="tablist" aria-label="الفترة">
        {PERIODS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={period === k} className={period === k ? 'on' : undefined} onClick={() => pick(() => setPeriod(k))}>{label}</button>
        ))}
      </div>

      <div className="cr-tiles">
        {GROUPS.map((g) => (
          <button key={g.key} type="button" className={`cr-tile ${g.key}${group === g.key ? ' on' : ''}`} onClick={() => pick(() => setGroup(g.key))} aria-pressed={group === g.key}>
            <b>{count(g.of)}</b>
            <span>{g.key === 'all' ? 'ليدز دخلت' : g.label}</span>
          </button>
        ))}
      </div>

      {data.campaigns && data.campaigns.length > 0 && <DoctorCampaigns rows={data.campaigns} title={`نتائج الحملات (آخر ${data.leadDays ?? 180} يومًا)`} />}

      <section className="cr-card">
        <h3>الحجوزات الجاية <small>{upcoming.length}</small></h3>
        {upcoming.length === 0 ? (
          <p className="cr-empty">مفيش حجوزات جاية دلوقتي.</p>
        ) : (
          <ul className="cr-upcoming">
            {upcoming.slice(0, 30).map((b) => {
              const st = STATES[b.state] ?? { label: b.state, tone: 'slate' };
              const phone = b.leadPhone || b.whatsappPhone;
              return (
                <li key={b.id}>
                  <div className="cr-when"><b>{dayOf(b.scheduledFor) === today ? 'النهارده' : dayTitle(dayOf(b.scheduledFor))}</b><span>{clock(b.scheduledFor)}</span></div>
                  <div className="cr-who">
                    <b>{b.caseName || b.leadName || '—'}</b>
                    <span>{[b.serviceName, phone].filter(Boolean).join(' · ')}</span>
                  </div>
                  <span className={`cr-badge ${st.tone}`}>{st.label}</span>
                  {phone && <a className="cr-wa" href={wa(b.whatsappPhone || phone)} target="_blank" rel="noreferrer">واتساب</a>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="cr-card">
        <div className="cr-list-head">
          <h3>كل ليد وحصل معاه إيه <small>{shown.length}</small></h3>
          <input className="cr-search" value={q} onChange={(e) => pick(() => setQ(e.target.value))} placeholder="ابحث بالاسم أو الرقم" aria-label="بحث" />
        </div>
        {shown.length === 0 ? (
          <p className="cr-empty">{inPeriod.length ? 'مفيش ليدز بالفلتر ده.' : 'مفيش ليدز دخلت في الفترة دي.'}</p>
        ) : (
          <div className="cr-table-wrap">
            <table className="cr-table">
              <thead><tr><th>الليد</th><th>دخل يوم</th><th>الخدمة</th><th>النتيجة</th></tr></thead>
              <tbody>
                {shown.slice(0, limit).map((l) => {
                  const r = RESULTS[l.result] ?? { label: l.result, tone: 'slate' };
                  return (
                    <tr key={l.id}>
                      <td><b>{l.name || 'بدون اسم'}</b>{l.phone && <div className="cr-phone" dir="ltr">{l.phone}</div>}</td>
                      <td className="cr-nowrap">{shortDay(l.arrivedOn)}</td>
                      <td>{l.serviceName || '—'}</td>
                      <td>
                        <span className={`cr-badge ${r.tone}`}>{r.label}</span>
                        {l.booking && <div className="cr-sub">ميعاده: {dayTitle(dayOf(l.booking.scheduledFor))} {clock(l.booking.scheduledFor)}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {shown.length > limit && <button type="button" className="cr-btn cr-more" onClick={() => setLimit((n) => n + PAGE)}>اعرض {Math.min(PAGE, shown.length - limit)} كمان</button>}
      </section>

      <p className="cr-foot">
        الصفحة بتعرض الليدز اللي دخلت من الحملة في آخر {data.leadDays ?? 180} يوم ونتيجة كل واحد لحد دلوقتي، وبتتحدّث لوحدها كل دقيقة. رقم الليد بيظهر كامل لما يحجز.
      </p>
    </div>
  );
}

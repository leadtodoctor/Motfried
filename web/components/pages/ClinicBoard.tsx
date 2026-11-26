'use client';

import { motion, useReducedMotion } from 'motion/react';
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

/** A booking's state, and its colour. */
export const STATES: Record<string, { label: string; tone: string }> = {
  pending: { label: 'بانتظار التأكيد', tone: 'amber' },
  confirmed: { label: 'مؤكد', tone: 'green' },
  moved: { label: 'أُجّل إلى موعد جديد', tone: 'violet' },
  unreached: { label: 'لم يرد على التذكير', tone: 'slate' },
  overdue: { label: 'فات موعده دون نتيجة', tone: 'red' },
  attended: { label: 'حضر وتم الكشف', tone: 'teal' },
  no_show: { label: 'لم يحضر', tone: 'red' },
  cancelled: { label: 'ملغى', tone: 'slate' },
};
/** What became of a lead. */
const RESULTS: Record<string, { label: string; tone: string }> = {
  attended: { label: 'حضر وتم الكشف', tone: 'teal' },
  booked: { label: 'حجز', tone: 'green' },
  overdue: { label: 'فات موعده', tone: 'red' },
  no_show: { label: 'حجز ولم يحضر', tone: 'red' },
  following: { label: 'مهتم - قيد المتابعة', tone: 'amber' },
  trying: { label: 'جارٍ التواصل معه', tone: 'blue' },
  unreachable: { label: 'لم يرد', tone: 'slate' },
  not_interested: { label: 'غير مهتم', tone: 'slate' },
};
const GROUPS: { key: string; label: string; of: string[] }[] = [
  { key: 'all', label: 'إجمالي الليدز', of: [] },
  { key: 'booked', label: 'حجزوا', of: ['booked', 'attended', 'no_show', 'overdue'] },
  { key: 'attended', label: 'حضروا', of: ['attended'] },
  { key: 'no_show', label: 'لم يحضروا', of: ['no_show'] },
  { key: 'open', label: 'قيد المتابعة', of: ['following', 'trying'] },
  { key: 'lost', label: 'غير مهتمين أو لم يردوا', of: ['not_interested', 'unreachable'] },
];
type Period = '7' | '30' | 'month' | 'all';
const PERIODS: [Period, string][] = [['7', 'آخر 7 أيام'], ['30', 'آخر 30 يومًا'], ['month', 'هذا الشهر'], ['all', 'كل الفترة']];

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EASE = [0.23, 1, 0.32, 1] as const;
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
 * صفحة العيادة: what the campaigns brought this clinic. The period's numbers, the results per campaign, the bookings
 * coming up, and every lead with what became of it. The same page in the dashboard (صفحات العيادات) and behind the
 * clinic's password.
 */
export function ClinicBoard({ data, onRefresh, busy }: { data: ClinicData; onRefresh?: () => void; busy?: boolean }) {
  const reduce = useReducedMotion();
  const [period, setPeriod] = useState<Period>('30');
  const [group, setGroup] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const today = data.today;
  const leads = data.leads ?? [];
  const days = data.leadDays ?? 180;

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
  const appear = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, delay: i * 0.04, ease: EASE } });
  const total = inPeriod.length;

  return (
    <div className="cr" dir="rtl">
      <motion.header className="cr-head" {...appear(0)}>
        <div className="cr-title">
          <span className="cr-avatar" aria-hidden="true">{data.clinic.name.trim()[0] ?? '؟'}</span>
          <div>
            <h2>{data.clinic.name}</h2>
            <p>نتائج الحملات{data.clinic.city ? ` · ${data.clinic.city}` : ''}</p>
          </div>
        </div>
        <div className="cr-sync">
          <span><i className="cr-live" aria-hidden="true" />آخر تحديث {clock(new Date(data.generatedAt).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }))}</span>
          {onRefresh && <button type="button" className="cr-btn" onClick={onRefresh} disabled={busy}>{busy ? 'جارٍ التحديث…' : 'تحديث'}</button>}
        </div>
      </motion.header>

      <div className="cr-periods" role="tablist" aria-label="الفترة">
        {PERIODS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={period === k} className={period === k ? 'on' : undefined} onClick={() => pick(() => setPeriod(k))}>
            {period === k && <motion.span layoutId="cr-period" className="cr-period-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span className="cr-period-txt">{label}</span>
          </button>
        ))}
      </div>

      <div className="cr-tiles">
        {GROUPS.map((g, i) => {
          const n = count(g.of);
          return (
            <motion.button
              key={g.key}
              type="button"
              className={`cr-tile ${g.key}${group === g.key ? ' on' : ''}`}
              onClick={() => pick(() => setGroup(g.key))}
              aria-pressed={group === g.key}
              {...appear(i + 1)}
              whileHover={reduce ? undefined : { y: -2 }}
              whileTap={{ scale: 0.98 }}
            >
              <span className="cr-tile-label"><i aria-hidden="true" />{g.label}</span>
              <b>{n}</b>
              <small>{g.key === 'all' ? 'في الفترة المحددة' : total ? `${Math.round((n / total) * 100)}% من الإجمالي` : '0% من الإجمالي'}</small>
            </motion.button>
          );
        })}
      </div>

      {data.campaigns && data.campaigns.length > 0 && <DoctorCampaigns rows={data.campaigns} title={`النتائج حسب الحملة (آخر ${days} يومًا)`} />}

      <section className="cr-card">
        <div className="cr-card-head">
          <h3>الحجوزات القادمة <small>{upcoming.length}</small></h3>
        </div>
        {upcoming.length === 0 ? (
          <p className="cr-empty">لا توجد حجوزات قادمة حاليًا.</p>
        ) : (
          <ul className="cr-upcoming">
            {upcoming.slice(0, 30).map((b) => {
              const st = STATES[b.state] ?? { label: b.state, tone: 'slate' };
              const phone = b.leadPhone || b.whatsappPhone;
              const isToday = dayOf(b.scheduledFor) === today;
              return (
                <li key={b.id}>
                  <div className={`cr-when${isToday ? ' today' : ''}`}><b>{isToday ? 'اليوم' : dayTitle(dayOf(b.scheduledFor))}</b><span>{clock(b.scheduledFor)}</span></div>
                  <div className="cr-who">
                    <b>{b.caseName || b.leadName || 'بدون اسم'}</b>
                    {(b.serviceName || phone) && <span>{b.serviceName}{b.serviceName && phone ? ' · ' : ''}{phone && <bdi dir="ltr">{phone}</bdi>}</span>}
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
        <div className="cr-card-head">
          <h3>الليدز ونتيجة كل منها <small>{shown.length}</small></h3>
          <input className="cr-search" type="search" value={q} onChange={(e) => pick(() => setQ(e.target.value))} placeholder="ابحث بالاسم أو الرقم" aria-label="بحث في الليدز" />
        </div>
        {shown.length === 0 ? (
          <p className="cr-empty">{inPeriod.length ? 'لا توجد ليدز تطابق هذا الاختيار.' : 'لم تصل ليدز في هذه الفترة.'}</p>
        ) : (
          <div className="cr-table-wrap">
            <table className="cr-table">
              <thead><tr><th>الاسم</th><th>تاريخ الوصول</th><th>الخدمة</th><th>النتيجة</th></tr></thead>
              <tbody>
                {shown.slice(0, limit).map((l) => {
                  const r = RESULTS[l.result] ?? { label: l.result, tone: 'slate' };
                  return (
                    <tr key={l.id}>
                      <td><b>{l.name || 'بدون اسم'}</b>{l.phone && <div className="cr-phone" dir="ltr">{l.phone}</div>}</td>
                      <td className="cr-nowrap">{shortDay(l.arrivedOn)}</td>
                      <td>{l.serviceName || <span className="cr-dim">غير محددة</span>}</td>
                      <td>
                        <span className={`cr-badge ${r.tone}`}>{r.label}</span>
                        {l.booking && <div className="cr-sub">الموعد: {dayTitle(dayOf(l.booking.scheduledFor))} {clock(l.booking.scheduledFor)}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {shown.length > limit && <button type="button" className="cr-btn cr-more" onClick={() => setLimit((n) => n + PAGE)}>عرض {Math.min(PAGE, shown.length - limit)} إضافية</button>}
      </section>

      <p className="cr-foot">
        تعرض هذه الصفحة الليدز الواردة من الحملات خلال آخر {days} يومًا ونتيجة كل منها حتى الآن، وتتحدّث تلقائيًا كل دقيقة. يظهر رقم العميل كاملًا بعد الحجز.
      </p>
    </div>
  );
}

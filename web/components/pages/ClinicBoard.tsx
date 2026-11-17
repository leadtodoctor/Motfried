'use client';

import { useMemo, useState } from 'react';

export interface ClinicEvent { kind: string; detail: any; at: string | null; byName: string | null }
export interface ClinicBooking {
  id: number; state: string; status: string; scheduledFor: string; leadName: string | null; caseName?: string | null; leadPhone: string | null; whatsappPhone?: string | null;
  serviceName: string | null; notes?: string | null; bookedByName: string | null; bookedAt?: string | null; campaignName?: string | null; fromCases?: boolean; events: ClinicEvent[];
}
export interface ClinicData { clinic: { name: string; city: string | null }; today: string; generatedAt: string; bookings: ClinicBooking[] }

/** The clinic's words for each state, and its colour (the old page's palette). */
export const STATES: Record<string, { label: string; tone: string }> = {
  pending: { label: 'مستني تأكيد', tone: 'amber' },
  confirmed: { label: 'مؤكد', tone: 'green' },
  moved: { label: 'اتأجل لميعاد جديد', tone: 'violet' },
  unreached: { label: 'مردّش على التذكير', tone: 'slate' },
  overdue: { label: 'معاده عدّى بلا نتيجة', tone: 'red' },
  attended: { label: 'حضر - تم الكشف', tone: 'teal' },
  no_show: { label: 'مجاش', tone: 'red' },
  cancelled: { label: 'ملغي', tone: 'red' },
};
const EVENT: Record<string, string> = {
  booked: 'اتحجز', rescheduled: 'اتغيّر الميعاد', reminder_message: 'اتبعتله رسالة تذكير', examined: 'تم الكشف', no_show: 'مجاش',
  attendance_cleared: 'اتمسحت نتيجة الزيارة', cancelled: 'اتلغى', case_renamed: 'اتغيّر اسم الحالة',
};
const DAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
type Tab = 'today' | 'week' | 'coming' | 'past' | 'all';
const TABS: [Tab, string][] = [['today', 'النهارده'], ['week', 'الأسبوع'], ['coming', 'الجاي كله'], ['past', 'اللي فات'], ['all', 'الكل']];

const dayOf = (s: string) => String(s).slice(0, 10);
function addDays(day: string, n: number) { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const weekday = (day: string) => DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
const dayTitle = (day: string) => { const d = new Date(`${day}T12:00:00Z`); return `${weekday(day)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
function clock(s: string | null | undefined) {
  const t = String(s ?? '').slice(11, 16);
  if (!/^\d\d:\d\d$/.test(t)) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}
const stamp = (s: string | null) => (s ? `${dayTitle(dayOf(s))} ${clock(s.replace('T', ' '))}` : '');
const wa = (p: string) => `https://wa.me/${p.replace(/\D/g, '').replace(/^0/, '20')}`;
const digits = (s: string) => s.replace(/\D/g, '');

/** صفحة العيادة: the clinic's bookings by day, coloured by state, with counters, tabs, search and each booking's story. */
export function ClinicBoard({ data, onRefresh, busy }: { data: ClinicData; onRefresh?: () => void; busy?: boolean }) {
  const [tab, setTab] = useState<Tab>('week');
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const today = data.today;
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, 7);

  const counts = useMemo(() => {
    const b = data.bookings;
    const upcoming = b.filter((x) => dayOf(x.scheduledFor) >= today && x.state !== 'cancelled');
    return {
      today: b.filter((x) => dayOf(x.scheduledFor) === today && x.state !== 'cancelled').length,
      tomorrow: b.filter((x) => dayOf(x.scheduledFor) === tomorrow && x.state !== 'cancelled').length,
      week: upcoming.filter((x) => dayOf(x.scheduledFor) < weekEnd).length,
      pending: upcoming.filter((x) => x.state === 'pending').length,
      overdue: b.filter((x) => x.state === 'overdue').length,
    };
  }, [data, today, tomorrow, weekEnd]);

  const inTab = (x: ClinicBooking) => {
    const d = dayOf(x.scheduledFor);
    if (tab === 'today') return d === today;
    if (tab === 'week') return d >= today && d < weekEnd;
    if (tab === 'coming') return d >= today;
    if (tab === 'past') return d < today;
    return true;
  };
  const term = q.trim().toLowerCase();
  const match = (x: ClinicBooking) => !term || [x.leadName, x.caseName, x.leadPhone, x.whatsappPhone].some((v) => v && (String(v).toLowerCase().includes(term) || (digits(term) && digits(String(v)).includes(digits(term)))));
  const visible = data.bookings.filter((x) => inTab(x) && match(x));
  const chips = Object.keys(STATES).map((k) => [k, visible.filter((x) => x.state === k).length] as const).filter(([, n]) => n > 0);
  const shown = visible.filter((x) => !only || x.state === only);
  // upcoming days read forward, past days read back from yesterday
  const forward = tab !== 'past' && tab !== 'all';
  const sorted = [...shown].sort((a, b) => (forward ? a.scheduledFor.localeCompare(b.scheduledFor) : b.scheduledFor.localeCompare(a.scheduledFor)));
  const groups: [string, ClinicBooking[]][] = [];
  for (const x of sorted) {
    const d = dayOf(x.scheduledFor);
    if (groups.length && groups[groups.length - 1][0] === d) groups[groups.length - 1][1].push(x); else groups.push([d, [x]]);
  }
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="cb">
      <header className="cb-head">
        <div className="cb-title">
          <span className="cb-logo" aria-hidden="true" />
          <div><h2>{data.clinic.name}</h2><span>حجوزات العيادة{data.clinic.city ? ` · ${data.clinic.city}` : ''}</span></div>
        </div>
        <div className="cb-sync">
          <span className="cb-dot" aria-hidden="true" />
          <span>محدّث {clock(new Date(data.generatedAt).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }))}</span>
          {onRefresh && <button type="button" className="cb-refresh" onClick={onRefresh} disabled={busy} aria-label="تحديث" title="تحديث">↻</button>}
        </div>
      </header>

      <div className="cb-tiles">
        <div className="cb-tile green"><b>{counts.today}</b><span>حجوزات النهارده</span></div>
        <div className="cb-tile amber"><b>{counts.tomorrow}</b><span>بكرة</span></div>
        <div className="cb-tile blue"><b>{counts.week}</b><span>الأسبوع الجاي</span></div>
        <div className="cb-tile amber"><b>{counts.pending}</b><span>مستني تأكيد</span></div>
        <div className="cb-tile red"><b>{counts.overdue}</b><span>معاده عدّى بلا نتيجة</span></div>
      </div>

      <div className="cb-bar">
        <div className="cb-tabs" role="tablist">
          {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : undefined} onClick={() => { setTab(k); setOnly(null); }}>{label}</button>)}
        </div>
        <label className="cb-search"><span aria-hidden="true">🔍</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو الرقم" /></label>
      </div>

      {chips.length > 0 && (
        <div className="cb-chips">
          {chips.map(([k, n]) => (
            <button key={k} type="button" className={`cb-chip ${STATES[k].tone}${only === k ? ' on' : ''}`} onClick={() => setOnly(only === k ? null : k)} aria-pressed={only === k}>
              <i aria-hidden="true" />{STATES[k].label} {n}
            </button>
          ))}
        </div>
      )}

      {groups.length === 0 && <p className="cb-empty">مفيش حجوزات هنا.</p>}
      {groups.map(([day, list]) => (
        <section key={day} className="cb-day">
          <h3>{dayTitle(day)} {day === today && <span className="cb-today">النهارده</span>} <small>{list.length} حجوزات</small></h3>
          {list.map((x) => {
            const st = STATES[x.state] ?? { label: x.state, tone: 'slate' };
            const title = x.caseName || x.leadName || '—';
            const phone = x.leadPhone || x.whatsappPhone;
            return (
              <article key={x.id} className={`cb-card ${st.tone}`}>
                <div className="cb-time"><b>{clock(x.scheduledFor) || '—'}</b><span>{weekday(day)}</span></div>
                <div className="cb-body">
                  <div className="cb-row">
                    <h4>{title}</h4>
                    <span className={`cb-state ${st.tone}`}><i aria-hidden="true" />{st.label}</span>
                  </div>
                  {x.caseName && x.leadName && x.leadName !== x.caseName && <p className="cb-sub">العميل: {x.leadName}</p>}
                  <p className="cb-meta">
                    {x.serviceName && <span>🦷 {x.serviceName}</span>}
                    {phone && <a href={`tel:${phone}`} dir="ltr">📞 {phone}</a>}
                    {phone && <a href={wa(x.whatsappPhone || phone)} target="_blank" rel="noreferrer">واتساب</a>}
                  </p>
                  {(x.events.length > 0 || x.notes || x.bookedByName) && (
                    <button type="button" className="cb-more" onClick={() => toggle(x.id)} aria-expanded={open.has(x.id)}>التفاصيل ({x.events.length || 1})</button>
                  )}
                  {open.has(x.id) && (
                    <ul className="cb-story">
                      {x.bookedByName && <li>اتحجز عن طريق {x.bookedByName}{x.bookedAt ? ` · ${stamp(x.bookedAt)}` : ''}{x.campaignName ? ` · ${x.campaignName}` : ''}</li>}
                      {x.events.map((e, i) => <li key={i}>{EVENT[e.kind] ?? e.kind}{e.byName ? ` - ${e.byName}` : ''}{e.at ? ` · ${stamp(e.at)}` : ''}</li>)}
                      {x.notes && <li>ملاحظات: {x.notes}</li>}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ))}
      <p className="cb-foot">الصفحة بتتحدث لوحدها كل دقيقة. الحجوزات بتتعمل من تطبيق فريق المبيعات، ومفيش حاجة هنا بتتغير من العيادة.</p>
    </div>
  );
}

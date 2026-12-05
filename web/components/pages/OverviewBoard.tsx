'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { splitWall } from '../../lib/bookings';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';
import { useTerms } from '../shell/TermsProvider';

/** /overview/day: the day's arrivals, activity, reps and loose ends (backend reports/overview.service.ts). */
interface Todo { scheduled: number; untouched: number; secondDay: number; bookings: number; messages: number; attendance: number; total: number }
interface RepRow { id: string; name: string; callsToday: number; low: boolean; noWorkPresses: number; todo: Todo | null; stale: number; warning: boolean }
interface Sheet { id: number; label: string | null; enabled: boolean; lastPolledAt: string | null; lastError: string | null; doctorId: number; doctorName: string; leads7d: number }
interface NoShow { bookingId: number; at: string; leadId: number; leadName: string; doctorName: string | null; repName: string | null; nextDayCallAt: string | null; rebooked: boolean }
interface Day {
  date: string;
  isToday: boolean;
  lowWorkCalls: number;
  leadsToday: { total: number; bySource: Record<string, number>; byDoctor: { doctorId: number; doctorName: string; n: number }[] };
  activity: {
    bookingsMade: number; bookingsMadeCancelled: number; planStarted: number; outcomesLeads: number;
    visits: { total: number; examined: number; noShow: number; cancelled: number; unrecorded: number };
    outcomes: Record<string, number>;
    services: { name: string; made: number; visits: number; examined: number }[];
  };
  reps: RepRow[];
  sheets: Sheet[];
  noShowAfterConfirm: { from: string | null; to: string; rows: NoShow[] };
}
interface Booking { id: number; status: string; scheduled_for: string | null; reminder_outcome: string | null; reminder_message_at: string | null; no_answer_count: number; lead_id: number; lead_name: string; case_name: string | null; doctor_name: string; reminder_owner_name: string | null }
interface PoolRow { id: number; name: string; doctorId: number | null; doctorName: string | null; unowned: number; oldestCreatedAt: string | null }
interface Assign { reps: { primaryDoctorId: number | null; secondaryDoctorId: number | null; tertiaryDoctorId: number | null }[] }
interface Unworked { reps: { id: string; name: string; uncalled: number }[] }
interface BadgeRow { id: string; name: string; badge: { status: string; reason: string | null } }
interface Opt { id: number | string; name: string; doctorId?: number | null }

const SOURCE: Record<string, string> = { sheet: 'من الشيتات', link: 'من نموذج الطبيب', rep: 'أضافها الموظف', upload: 'من الرفع', import: 'استيراد', manual: 'يدوي' };
const OUTCOME: Record<string, string> = { booked: 'حجز', very_interested: 'مهتم جدًا', interested: 'مهتم', follow_up: 'متابعة لاحقة', no_answer: 'لم يرد', not_interested: 'غير مهتم', unreachable: 'مغلق' };

const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const plusDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const opt = <T,>(p: Promise<T>) => p.catch(() => null);

/** One card: a title, the number that matters, what it means, and the rows behind it. */
function Card({ title, count, alert, hint, href, linkLabel, empty, children }: { title: string; count: number | null; alert?: boolean; hint: string; href?: string; linkLabel?: string; empty: string; children?: React.ReactNode }) {
  const has = !!children && (Array.isArray(children) ? children.length > 0 : true);
  return (
    <section className={`card ov-card${alert && count ? ' is-alert' : ''}`}>
      <div className="ov-card-head">
        <h3>{title}</h3>
        <span className={`ov-count${alert && count ? ' alert' : ''}`}>{count ?? '—'}</span>
      </div>
      <p className="hint ov-card-hint">{hint}</p>
      {has ? <ul className="ov-list">{children}</ul> : <p className="hint ov-empty">{empty}</p>}
      {href && <Link href={href} className="ov-more">{linkLabel ?? 'التفاصيل'}</Link>}
    </section>
  );
}
const Row = ({ title, meta, href }: { title: React.ReactNode; meta?: React.ReactNode; href?: string }) => (
  <li>{href ? <Link href={href}>{title}</Link> : <span>{title}</span>}{meta != null && <span className="hint">{meta}</span>}</li>
);

/**
 * The overview's working half, like the original dashboard's first page: what came in, what the period produced, and every
 * loose end that needs a manager today: reps with work who are not working, the backlog, today's and tomorrow's visits
 * and their reminder calls, confirmed visits that did not show, sheets that stopped bringing leads, units nobody is
 * linked to, the stock waiting per unit. The filter bar (unit, campaign, rep, dates) drives the numbers that follow it.
 */
export function OverviewBoard({ canManage }: { canManage: boolean }) {
  const t = useTerms();
  const today = cairoToday();
  const [doctorId, setDoctorId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [repId, setRepId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [doctors, setDoctors] = useState<Opt[]>([]);
  const [campaigns, setCampaigns] = useState<Opt[]>([]);
  const [day, setDay] = useState<Day | null>(null);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [pool, setPool] = useState<PoolRow[] | null>(null);
  const [assign, setAssign] = useState<Assign | null>(null);
  const [unworked, setUnworked] = useState<Unworked | null>(null);
  const [badges, setBadges] = useState<BadgeRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void opt(apiRequest<any[]>('/doctors')).then((d) => setDoctors((d ?? []).filter((x) => x.active !== false).map((x) => ({ id: x.id, name: x.name }))));
    void opt(apiRequest<any[]>('/campaigns')).then((c) => setCampaigns((c ?? []).map((x) => ({ id: x.id, name: x.name, doctorId: x.doctor_id ?? x.doctorId ?? null }))));
  }, []);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ date: today });
    if (doctorId) qs.set('doctorId', doctorId);
    if (campaignId) qs.set('campaignId', campaignId);
    if (repId) qs.set('repId', repId);
    if (from) qs.set('fromDate', from);
    if (to) qs.set('toDate', to);
    const bq = new URLSearchParams({ from: today, to: plusDays(today, 1) });
    if (doctorId) bq.set('doctor_id', doctorId);
    try {
      setError('');
      setDay(await apiRequest<Day>(`/overview/day?${qs}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر تحميل ملخص اليوم');
    }
    void opt(apiRequest<{ bookings: Booking[] }>(`/bookings?${bq}`)).then((r) => setBookings(r ? r.bookings : null));
    if (canManage) {
      void opt(apiRequest<{ campaigns: PoolRow[] }>('/distribution/pool')).then((r) => setPool(r ? r.campaigns ?? (r as any).doctors ?? [] : null));
      void opt(apiRequest<Assign>('/distribution/assignments')).then(setAssign);
      void opt(apiRequest<Unworked>('/distribution/unworked-claims')).then(setUnworked);
    }
    void opt(apiRequest<{ reps: BadgeRow[] }>(`/performance/badges?date=${plusDays(today, -1)}`)).then((r) => setBadges(r ? r.reps : null));
  }, [today, doctorId, campaignId, repId, from, to, canManage]);

  useEffect(() => { void load(); }, [load]);

  const campaignOpts = useMemo(() => (doctorId ? campaigns.filter((c) => String(c.doctorId) === doctorId) : campaigns), [campaigns, doctorId]);
  const reps = day?.reps ?? [];
  const filtered = !!(doctorId || campaignId || repId || from || to);
  const clear = () => { setDoctorId(''); setCampaignId(''); setRepId(''); setFrom(''); setTo(''); };

  const idle = reps.filter((r) => r.warning);
  const low = reps.filter((r) => r.low);
  const backlog = reps.filter((r) => (r.todo?.total ?? 0) > 0).sort((a, b) => (b.todo?.total ?? 0) - (a.todo?.total ?? 0));
  const live = (bookings ?? []).filter((b) => b.status === 'scheduled').sort((a, b) => String(a.scheduled_for).localeCompare(String(b.scheduled_for)));
  const unconfirmed = live.filter((b) => b.reminder_outcome !== 'reminder_confirmed').length;
  const staleSheets = (day?.sheets ?? []).filter((s) => !s.enabled || s.lastError || s.leads7d === 0);
  const linked = new Set<number>();
  (assign?.reps ?? []).forEach((r) => [r.primaryDoctorId, r.secondaryDoctorId, r.tertiaryDoctorId].forEach((d) => d && linked.add(d)));
  const unlinked = assign ? doctors.filter((d) => !linked.has(Number(d.id))) : [];
  const stock = (pool ?? []).filter((p) => p.unowned > 0);
  const stockTotal = stock.reduce((a, p) => a + p.unowned, 0);
  const badgeBad = (badges ?? []).filter((b) => b.badge?.status === 'bad');
  const badgeGood = (badges ?? []).filter((b) => b.badge?.status === 'good').length;
  const reminderText = (b: Booking) =>
    b.reminder_outcome === 'reminder_confirmed' ? 'أكّد' : b.reminder_outcome === 'reminder_no_answer' ? `لم يرد${b.no_answer_count > 1 ? ` ×${b.no_answer_count}` : ''}` : b.reminder_outcome === 'reminder_rescheduled' ? 'طلب التأجيل' : 'لم تتم مكالمة التذكير';
  const a = day?.activity;
  const period = filtered && (from || to) ? `${from || '…'} ← ${to || 'اليوم'}` : 'اليوم';

  return (
    <div className="ov-board">
      <div className="card ov-filters" role="search" aria-label="تصفية الملخص">
        <label><span>{t.unit}</span>
          <Select value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setCampaignId(''); }}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        <label><span>{t.campaign}</span>
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">كل {t.campaigns}</option>
            {campaignOpts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label><span>{t.rep}</span>
          <Select value={repId} onChange={(e) => setRepId(e.target.value)}>
            <option value="">الكل</option>
            {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </label>
        <div className="ov-field"><span>من</span><DateField value={from} max={to || today} clearable onChange={setFrom} aria-label="من" /></div>
        <div className="ov-field"><span>إلى</span><DateField value={to} min={from || undefined} max={today} clearable onChange={setTo} aria-label="إلى" /></div>
        {filtered && <button type="button" onClick={clear}>مسح التصفية</button>}
      </div>
      {error && <p className="hint" role="alert">{error}</p>}

      {day && a && (
        <div className="tiles">
          <div className="tile"><div className="label">{t.clients} جدد ({period})</div><div className="value">{day.leadsToday.total}</div>
            <div className="pct">{Object.entries(day.leadsToday.bySource).filter(([, n]) => n).map(([k, n]) => `${SOURCE[k] ?? k}: ${n}`).join(' · ') || 'لا شيء بعد'}</div></div>
          <div className="tile"><div className="label">{t.bookings} تمت ({period})</div><div className="value">{a.bookingsMade}</div>
            <div className="pct">{a.bookingsMadeCancelled ? `منها ${a.bookingsMadeCancelled} أُلغي` : ' '}</div></div>
          <div className="tile"><div className="label">{t.visits} في الفترة</div><div className="value">{a.visits.total - a.visits.cancelled}</div>
            <div className="pct">{t.attended}: {a.visits.examined} · لم يحضر: {a.visits.noShow} · يحتاج تسجيل: {a.visits.unrecorded}</div></div>
          <div className="tile"><div className="label">بدأوا {t.plan}</div><div className="value">{a.planStarted}</div></div>
          <div className="tile"><div className="label">نتائج المكالمات ({a.outcomesLeads} {t.lead})</div>
            <div className="pct" style={{ marginTop: 6, lineHeight: 1.8 }}>{Object.entries(a.outcomes).filter(([, n]) => n).map(([k, n]) => `${OUTCOME[k] ?? k}: ${n}`).join(' · ') || 'لا توجد نتائج بعد'}</div></div>
        </div>
      )}

      <div className="ov-grid">
        <Card title={`${t.reps} لديهم عمل ولا يعملون`} count={day ? idle.length : null} alert href="/attendance" linkLabel="الحضور وضغطات «لا يوجد عمل»"
          hint={`لديه عمل منتظر اليوم، وأجرى أقل من ${day?.lowWorkCalls ?? 20} مكالمة، ولم يضغط «لا يوجد عمل». تواصل معه لمعرفة السبب.`} empty="لا أحد ✓">
          {idle.map((r) => <Row key={r.id} title={r.name} meta={`${r.callsToday} مكالمة · ${r.todo?.total ?? 0} مهمة منتظرة`} />)}
        </Card>

        <Card title="عمل قليل أو لم يعمل" count={day ? low.length : null} alert href="/calls" linkLabel="سجل المكالمات"
          hint={`كل ${t.rep} أجرى أقل من ${day?.lowWorkCalls ?? 20} مكالمة صادرة على خط العمل اليوم، وعدد ضغطاته على «لا يوجد عمل». المكالمات من سجل الهاتف نفسه.`} empty="الكل تجاوز الحد ✓">
          {low.map((r) => <Row key={r.id} title={r.name} meta={`${r.callsToday} مكالمة${r.noWorkPresses ? ` · «لا يوجد عمل» ×${r.noWorkPresses}` : ''}`} />)}
        </Card>

        <Card title="العمل المتراكم" count={day ? backlog.reduce((s, r) => s + (r.todo?.total ?? 0), 0) : null} alert href="/workload" linkLabel="حمل العمل"
          hint={`ما ينتظر كل ${t.rep} الآن: ${t.leads} لم يُتصل بها، متابعات اليوم، اليوم الثاني، مكالمات التذكير، رسائل التأكيد، و${t.visits} تحتاج تسجيل.`} empty="لا يوجد عمل متراكم ✓">
          {backlog.map((r) => (
            <Row key={r.id} title={r.name} meta={[
              r.todo?.untouched ? `لم يُتصل: ${r.todo.untouched}` : null, r.todo?.scheduled ? `متابعات: ${r.todo.scheduled}` : null,
              r.todo?.secondDay ? `اليوم الثاني: ${r.todo.secondDay}` : null, r.todo?.bookings ? `تذكير: ${r.todo.bookings}` : null,
              r.todo?.messages ? `رسائل: ${r.todo.messages}` : null, r.todo?.attendance ? `تسجيل ${t.visit}: ${r.todo.attendance}` : null,
            ].filter(Boolean).join(' · ')} />
          ))}
        </Card>

        <Card title={`تأكيد ${t.bookings} اليوم وغدًا`} count={bookings ? unconfirmed : null} alert href="/bookings" linkLabel={`كل ${t.bookings}`}
          hint={`كل ${t.booking} موعده اليوم أو غدًا، وما انتهت إليه مكالمة التذكير. الرقم = من لم يؤكد بعد.`} empty={`لا توجد ${t.bookings} اليوم ولا غدًا`}>
          {live.map((b) => {
            const w = splitWall(b.scheduled_for);
            return <Row key={b.id} href={`/leads/${b.lead_id}`} title={b.case_name || b.lead_name}
              meta={[w.date === today ? `اليوم ${w.time}` : `غدًا ${w.time}`, reminderText(b), b.reminder_message_at ? 'الرسالة ✓' : null, b.reminder_owner_name].filter(Boolean).join(' · ')} />;
          })}
        </Card>

        <Card title="أكّدوا ولم يحضروا" count={day ? day.noShowAfterConfirm.rows.length : null} alert href="/bookings" linkLabel={`كل ${t.bookings}`}
          hint={`أكّدوا في مكالمة التذكير ثم سُجّل عليهم «لم يحضر». آخر 7 أيام، أو الفترة المختارة.`} empty="لا أحد ✓">
          {(day?.noShowAfterConfirm.rows ?? []).map((r) => (
            <Row key={r.bookingId} href={`/leads/${r.leadId}`} title={r.leadName}
              meta={[splitWall(r.at).date, r.doctorName, r.rebooked ? `أُعيد ${t.booking}` : r.nextDayCallAt ? `مكالمة يوم ${splitWall(r.nextDayCallAt).date}` : null].filter(Boolean).join(' · ')} />
          ))}
        </Card>

        <Card title={`${t.bookings} حسب ${t.service}`} count={a ? a.services.reduce((s, x) => s + x.made, 0) : null} href="/bookings" linkLabel={`كل ${t.bookings}`}
          hint={`${t.bookings} الفترة مقسّمة على ${t.service}: كم ${t.booking} تم، وكم موعد ${t.visit} في الفترة، وكم حضر منهم فعلًا.`} empty={`لا توجد ${t.bookings} في الفترة`}>
          {(a?.services ?? []).map((s) => <Row key={s.name} title={s.name} meta={`${t.booking}: ${s.made} · مواعيد: ${s.visits} · ${t.attended}: ${s.examined}`} />)}
        </Card>

        <Card title="شيتات مربوطة ولا تُدخل عملاء" count={day ? staleSheets.length : null} alert href="/campaigns" linkLabel={t.campaigns}
          hint="كل شيت مربوط لم يدخل منه عميل في آخر 7 أيام، أو متوقف، أو آخر قراءة له فيها خطأ: إما الإعلان متوقف، أو الشيت تغيّر، أو الرابط يحتاج إعادة ربط." empty="كل الشيتات تعمل ✓">
          {staleSheets.map((s) => <Row key={s.id} title={`${s.doctorName}${s.label ? ` — ${s.label}` : ''}`} meta={!s.enabled ? 'متوقف' : s.lastError ? `خطأ: ${s.lastError}` : 'لا عملاء منذ 7 أيام'} />)}
        </Card>

        {canManage && (
          <Card title={`سحبوا ${t.leads} ولم يتصلوا`} count={unworked ? unworked.reps.reduce((s, r) => s + r.uncalled, 0) : null} alert href="/workload" linkLabel="حمل العمل"
            hint={`${t.leads} سحبها ${t.rep} ولم يتصل بها بعد.`} empty="كل ما سُحب تم الاتصال به ✓">
            {(unworked?.reps ?? []).filter((r) => r.uncalled > 0).map((r) => <Row key={r.id} title={r.name} meta={`${r.uncalled} ${t.lead}`} />)}
          </Card>
        )}

        {canManage && (
          <Card title={`${t.units} بدون ${t.rep}`} count={assign ? unlinked.length : null} alert href="/distribution" linkLabel="التوزيع والربط"
            hint={`${t.unit} نشط ولا يوجد ${t.rep} مربوط به (أساسي أو احتياطي): ${t.leads} تبقى في ${t.pool} ولا يسحبها أحد حتى تربطه.`} empty="كل الوحدات مربوطة ✓">
            {unlinked.map((d) => <Row key={d.id} title={d.name} />)}
          </Card>
        )}

        {canManage && (
          <Card title={`${t.pool} حسب ${t.campaign}`} count={pool ? stockTotal : null} href="/distribution" linkLabel="التوزيع والربط"
            hint={`${t.leads} كل ${t.campaign} التي لم يسحبها أحد بعد (جديدة أو لم ترد وعادت). إن كان الرقم يكبر والوحدة لها موظفون، فهم لا يسحبون.`} empty={`${t.pool} فارغ`}>
            {stock.map((p) => <Row key={p.id} title={`${p.doctorName ?? 'عامة'} — ${p.name}`} meta={`${p.unowned} ${t.lead}${p.oldestCreatedAt ? ` · أقدمها ${splitWall(p.oldestCreatedAt).date}` : ''}`} />)}
          </Card>
        )}

        <Card title="لم يحققوا هدف أمس" count={badges ? badgeBad.length : null} alert href="/attendance" linkLabel="الأهداف والشارات"
          hint={`شارة «يحتاج تحسينًا» ليوم أمس: انتهى اليوم ولم يبلغ الموظف هدفه، ولا يوجد إعفاء. ${badges ? `بلغ الهدف: ${badgeGood}.` : ''}`} empty="لا أحد ✓">
          {badgeBad.map((b) => <Row key={b.id} title={b.name} meta={b.badge.reason ?? 'لم يحقق الهدف'} />)}
        </Card>
      </div>
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useTerms } from '../shell/TermsProvider';
import { withAl, withoutAl } from '../../lib/terms';
import { downloadFile } from '../../lib/download';
import { ApiError, apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';

interface MediaDoctor { id: number; name: string; active: boolean; firstLeadDay: string | null }
interface Tally { leads: number; bookings: number; examined: number }
interface VerdictRow { key: keyof Tally; value: number; average: number; change: number | null }
export interface MediaDashboardData {
  doctor: { id: number; name: string } | null;
  campaign: { id: number; name: string } | null;
  from: string;
  to: string;
  today: string;
  firstLeadDay: string | null;
  verdict: null | { from: string; to: string; level: 'good' | 'watch' | 'bad'; label: string; rows: VerdictRow[] };
  totals: Tally & { weekly: Tally };
  interest: { veryInterested: number; interested: number; notInterested: number; unreached: number };
  statuses: { status: string; label: string; n: number }[];
  cohort: { leads: number; booked: number; examined: number };
  weeks: (Tally & { from: string; to: string })[];
  daily: (Tally & { day: string })[];
}
interface Share { n: number; pct: number }
interface CampaignRates { reached: number; booked: number; examined: number; showUp: number; plans: number }
interface CampaignCounts {
  leads: number; called: number; reached: number; calls: number; waiting: number; interested: number; notInterested: number;
  unreached: number; booked: number; examined: number; noShow: number; plans: number; rates: CampaignRates;
}
export interface CampaignPerformance extends CampaignCounts {
  id: number; name: string; active: boolean; doctorName: string | null; allDoctors: boolean; doctorCount: number;
  service: string | null; sheets: number; form: boolean; firstLeadDay: string | null; lastLeadDay: string | null;
}
export interface MediaCampaignsData { from: string; to: string; today: string; rows: CampaignPerformance[]; totals: CampaignCounts }
export interface WeeklyData {
  doctor: { id: number; name: string } | null;
  month: string;
  months: string[];
  today: string;
  weeks: {
    name: string; from: string; to: string; readyOn: string; state: 'ready' | 'running' | 'future'; leads: number | null;
    results: null | { interested: Share; notInterested: Share; unreached: Share; booked: Share; examined: Share; plan: Share };
  }[];
}

const SERIES = [
  // the system's palette (tokens.css): violet accent, teal, critical red
  { key: 'leads' as const, label: 'ليدز', fill: 'rgba(124, 58, 237, 0.28)', stroke: '#5b21b6', swatch: '#c4b5fd' },
  { key: 'bookings' as const, label: 'حجوزات', fill: 'rgba(5, 150, 105, 0.55)', stroke: '#047857', swatch: '#6ee7b7' },
  { key: 'examined' as const, label: 'كشوفات', fill: 'rgba(220, 38, 38, 0.55)', stroke: '#b91c1c', swatch: '#fca5a5' },
];
const VERDICT_WORDS: Record<keyof Tally, string> = { leads: 'ليدز', bookings: 'حجوزات', examined: 'كشوفات' };

/** 'YYYY-MM-DD' shifted by whole days on the calendar. */
function shift(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
const dm = (day: string) => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');

/** A smooth path through points (Catmull-Rom turned into cubic Béziers), the old dashboard's soft curves. */
function smooth(pts: [number, number][], floor = Infinity): string {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    // control points never dip under the zero line, so a curve between two zeros stays on it
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, Math.min(floor, p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, Math.min(floor, p2[1] - (p3[1] - p1[1]) / 6)];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** A tidy top for the y axis and its step (…, 10, 20, 50, 100, 200 …). */
function niceScale(max: number): { top: number; step: number } {
  if (max <= 5) return { top: 5, step: 1 };
  const raw = max / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  return { top: Math.ceil(max / step) * step, step };
}

/** Overlaid area chart of leads, bookings and visits; x labels thinned to fit, values on hover. */
function AreaChart({ points, xTitle, label, compact = false }: { points: (Tally & { x: string })[]; xTitle: string; label: string; compact?: boolean }) {
  const W = 960;
  const H = compact ? 300 : 420;
  const pad = { l: 64, r: 24, t: 70, b: 64 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const max = Math.max(1, ...points.map((p) => Math.max(p.leads, p.bookings, p.examined)));
  const { top, step } = niceScale(max);
  const x = (i: number) => pad.l + (points.length < 2 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const every = Math.max(1, Math.ceil(points.length / (compact ? 9 : 10)));
  const [hover, setHover] = useState<number | null>(null);
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="md-chart" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
      <g className="md-legend" transform={`translate(${W / 2}, 24)`}>
        {SERIES.slice().reverse().map((s, i) => (
          <g key={s.key} transform={`translate(${(i - 1) * 150 - 40}, 0)`}>
            <rect x={0} y={-12} width={36} height={24} rx={5} fill={s.swatch} stroke={s.stroke} strokeWidth={1.5} />
            <text x={44} y={6} fontSize={18}>{s.label}</text>
          </g>
        ))}
      </g>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="md-grid" />
          <text x={pad.l - 10} y={y(v) + 5} textAnchor="end" className="md-tick">{fmt(v)}</text>
        </g>
      ))}
      {points.map((p, i) => (i % every === 0 || i === points.length - 1) && (
        <g key={p.x}>
          <line x1={x(i)} x2={x(i)} y1={pad.t} y2={pad.t + ih} className="md-grid" />
          <text x={x(i)} y={pad.t + ih + 24} textAnchor="middle" className="md-tick">{p.x}</text>
        </g>
      ))}
      <rect x={pad.l} y={pad.t} width={iw} height={ih} className="md-frame" />
      {SERIES.map((s) => {
        const pts = points.map((p, i) => [x(i), y(p[s.key])] as [number, number]);
        const line = smooth(pts, y(0));
        const area = pts.length ? `${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : '';
        return (
          <g key={s.key}>
            <path d={area} fill={s.fill} />
            <path d={line} fill="none" stroke={s.stroke} strokeWidth={1.4} />
          </g>
        );
      })}
      <text x={pad.l + iw / 2} y={H - 10} textAnchor="middle" className="md-axis-title">{xTitle}</text>
      <text transform={`translate(20, ${pad.t + ih / 2}) rotate(-90)`} textAnchor="middle" className="md-axis-title">العدد</text>
      {points.map((p, i) => (
        <rect key={`h${p.x}`} x={x(i) - iw / Math.max(points.length, 1) / 2} y={pad.t} width={iw / Math.max(points.length, 1)} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
      ))}
      {hover !== null && points[hover] && (
        <g pointerEvents="none">
          <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#7c3aed" strokeDasharray="4 4" />
          <g transform={`translate(${Math.min(Math.max(x(hover) - 80, pad.l), W - pad.r - 160)}, ${pad.t + 8})`}>
            <rect width={160} height={104} rx={10} className="md-tip-box" />
            <text x={144} y={26} textAnchor="end" className="md-tip-title">{points[hover].x}</text>
            <line x1={12} x2={148} y1={36} y2={36} className="md-tip-rule" />
            {SERIES.map((s, k) => (
              <g key={s.key}>
                <circle cx={140} cy={54 + k * 20} r={5} fill={s.stroke} />
                <text x={128} y={59 + k * 20} textAnchor="end" className="md-tip-label">{s.label}</text>
                <text x={16} y={59 + k * 20} textAnchor="start" className="md-tip-value">{points[hover][s.key]}</text>
              </g>
            ))}
          </g>
        </g>
      )}
    </svg>
  );
}

/** The weekly report: the month in four weeks, each with the leads that arrived in it and what became of them by today. */
function WeeklyReport({ doctorId, campaignId, doctorName, onClose }: { doctorId: string; campaignId: string; doctorName: string; onClose: () => void }) {
  const t = useTerms();
  const [month, setMonth] = useState('');
  const [data, setData] = useState<WeeklyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams({ doctor_id: doctorId, ...(campaignId && { campaign_id: campaignId }), ...(month && { month }) });
    apiRequest<WeeklyData>(`/media/weekly?${q}`).then((d) => { setData(d); setError(null); }).catch((e) => setError(errText(e)));
  }, [doctorId, campaignId, month]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function exportWeek(from: string, to: string) {
    setBusy(from);
    try {
      await downloadFile(`/media/export?${new URLSearchParams({ doctor_id: doctorId, ...(campaignId && { campaign_id: campaignId }), from, to, kind: 'all' })}`, `leads-${from}-${to}.xlsx`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  const cell = (s: Share | undefined) => (s ? <><span className="md-pct">{s.pct}%</span> {s.n}</> : '—');
  return (
    <div className="md-modal-back" role="presentation" onClick={onClose}>
      <div className="md-modal" role="dialog" aria-modal="true" aria-label="التقرير الأسبوعي" onClick={(e) => e.stopPropagation()}>
        <div className="md-modal-head">
          <h2>التقرير الأسبوعي - {doctorName}</h2>
          <Select value={data?.month ?? month} onChange={(e) => setMonth(e.target.value)} aria-label="الشهر">
            {(data?.months ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
          <Select value="xlsx" aria-label="صيغة التصدير" onChange={() => undefined}><option value="xlsx">Excel</option></Select>
          <button type="button" className="md-close" onClick={onClose} aria-label="إغلاق">×</button>
        </div>
        <div className="md-keys">
          <span><i style={{ background: '#e8a33a' }} />مهتمون (لم يحجزوا بعد)</span>
          <span><i style={{ background: '#d33b3b' }} />غير مهتمين</span>
          <span><i style={{ background: '#94a3b8' }} />لم يردوا</span>
          <span><i style={{ background: '#0f8a6c' }} />حجزوا</span>
        </div>
        {error && <p className="md-error" role="alert">{error}</p>}
        <div className="md-table-wrap">
          <table className="md-table md-weeks">
            <thead>
              <tr><th>الأسبوع</th><th>ليدز جديدة</th><th>{t.status_interested} (لم يحجزوا)</th><th>{t.status_not_interested}</th><th>{t.status_no_answer}</th><th>{t.status_booked}</th><th>{t.status_examined}</th><th>بدأوا {t.plan}</th><th>التوزيع</th><th /></tr>
            </thead>
            <tbody>
              {!data && !error && <tr><td colSpan={10} className="md-hint">جاري التحميل…</td></tr>}
              {data?.weeks.map((w) => {
                const r = w.results;
                const muted = w.state !== 'ready';
                return (
                  <tr key={w.from} className={w.state === 'future' ? 'md-future' : undefined}>
                    <td><b className={muted ? 'md-muted' : undefined}>{w.name}</b><div className="md-sub">{dm(w.to)} - {dm(w.from)}</div></td>
                    <td>{w.leads ?? '—'}</td>
                    <td>{cell(r?.interested)}</td>
                    <td>{cell(r?.notInterested)}</td>
                    <td>{cell(r?.unreached)}</td>
                    <td>{cell(r?.booked)}</td>
                    <td>{cell(r?.examined)}</td>
                    <td>{cell(r?.plan)}</td>
                    <td>
                      {r && w.leads ? (
                        <span className="md-dist">
                          <span className="md-bar" aria-hidden="true">
                            <i style={{ width: `${r.interested.pct}%`, background: '#e8a33a' }} />
                            <i style={{ width: `${r.notInterested.pct}%`, background: '#d33b3b' }} />
                            <i style={{ width: `${r.unreached.pct}%`, background: '#94a3b8' }} />
                            <i style={{ width: `${r.booked.pct}%`, background: '#0f8a6c' }} />
                          </span>
                          <span className="md-pill good">حتى الآن</span>
                        </span>
                      ) : w.state === 'running' ? (
                        <span className="md-pill">الأسبوع جارٍ · يكتمل {dm(w.readyOn)}</span>
                      ) : w.state === 'future' ? (
                        <span className="md-pill">لم يبدأ بعد</span>
                      ) : (
                        <span className="md-pill">لا ليدز</span>
                      )}
                    </td>
                    <td>
                      {w.state !== 'future' && (
                        <button type="button" className="md-btn" disabled={busy === w.from || !w.leads} onClick={() => exportWeek(w.from, w.to < (data?.today ?? w.to) ? w.to : data!.today)}>
                          {busy === w.from ? '…' : 'تصدير'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="md-foot">
          يعرض كل أسبوع ليدزه ونتائجها حتى اليوم، ولو حجزوا أو كشفوا بعد انتهائه. تظهر النتائج بعد انتهاء الأسبوع
          بثلاثة أيام لاحتساب الحجوزات المتأخرة، ثم تستمر في التحديث. زر التصدير يُخرج ليدز الأسبوع.
        </p>
      </div>
    </div>
  );
}

/** Who a campaign books for, in the company's words. */
function campaignDoctors(c: CampaignPerformance, unit: string, units: string): string {
  if (c.doctorName) return c.doctorName;
  if (c.allDoctors) return `كل ${units}`;
  return c.doctorCount ? `${c.doctorCount} ${withoutAl(units)}` : `بدون ${unit}`;
}

/**
 * «الحملات ونتائجها»: every campaign over the dashboard's period, with what became of the leads it brought by today.
 * Read-only; a row opens that campaign in the charts below.
 */
function CampaignsTable({ data, selected, onPick, loading }: { data: MediaCampaignsData; selected: string; onPick: (id: string) => void; loading: boolean }) {
  const t = useTerms();
  const r = (n: number) => <span className="md-pct">{fmt(n)}%</span>;
  const row = (c: CampaignCounts) => (
    <>
      <td><b>{c.leads}</b></td>
      <td>{c.called} <span className="md-pct">{c.leads ? Math.round((c.called / c.leads) * 100) : 0}%</span></td>
      <td>{c.reached} {r(c.rates.reached)}</td>
      <td>{c.calls}</td>
      <td>{c.interested}</td>
      <td>{c.notInterested}</td>
      <td>{c.unreached}</td>
      <td>{c.waiting}</td>
      <td><b className="md-good">{c.booked}</b> {r(c.rates.booked)}</td>
      <td><b className="md-red">{c.examined}</b> {r(c.rates.examined)}</td>
      <td>{r(c.rates.showUp)}</td>
      <td>{c.noShow}</td>
      <td>{c.plans}</td>
    </>
  );
  return (
    <section className={`md-card md-campaigns${loading ? ' md-loading' : ''}`}>
      <h3>{t.campaigns} ونتائجها</h3>
      <p className="md-hint md-top-hint">
        {withAl(t.leads)} اللي دخلت من {dm(data.from)} لـ {dm(data.to)}، وحصل معاهم إيه لحد النهارده. دوس على {withAl(t.campaign)} عشان تشوف رسوماتها وتقريرها تحت.
      </p>
      <div className="md-table-wrap">
        <table className="md-table md-camp-table">
          <thead>
            <tr>
              <th>{withAl(t.campaign)}</th>
              <th>{t.leads}</th>
              <th>اتكلّمنا معاهم</th>
              <th>ردّوا</th>
              <th>المكالمات</th>
              <th>{t.status_interested}</th>
              <th>{t.status_not_interested}</th>
              <th>{t.status_no_answer} / مغلق</th>
              <th>{t.status_new}</th>
              <th>{t.bookings}</th>
              <th>{t.visits}</th>
              <th>نسبة الحضور</th>
              <th>{t.status_no_show}</th>
              <th>بدأوا {t.plan}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 && <tr><td colSpan={14} className="md-hint">مفيش {t.campaigns} في الفترة دي.</td></tr>}
            {data.rows.map((c) => (
              <tr key={c.id} className={`md-camp-row${String(c.id) === selected ? ' on' : ''}`} onClick={() => onPick(String(c.id) === selected ? '' : String(c.id))}>
                <td>
                  <button type="button" className="md-camp-name" aria-pressed={String(c.id) === selected}>{c.name}</button>
                  <div className="md-camp-meta">
                    <span className={c.active ? 'md-pill good' : 'md-pill'}>{c.active ? 'نشطة' : 'متوقفة'}</span>
                    <span>{campaignDoctors(c, t.unit, t.units)}</span>
                    {c.service && <span>· {c.service}</span>}
                    {c.sheets > 0 && <span>· {c.sheets === 1 ? 'شيت' : `${c.sheets} شيت`}</span>}
                    {c.form && <span>· فورم</span>}
                    {c.lastLeadDay && <span>· آخر {t.lead} {dm(c.lastLeadDay)}</span>}
                  </div>
                </td>
                {row(c)}
              </tr>
            ))}
          </tbody>
          {data.rows.length > 1 && (
            <tfoot>
              <tr className="md-camp-total"><td><b>الإجمالي</b></td>{row(data.totals)}</tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="md-foot">
        كل الأرقام عن {withAl(t.leads)} اللي دخلت في الفترة: «ردّوا» = اتوصلنا لهم أو حجزوا، نسبة {withAl(t.bookings)} و{withAl(t.visits)} من {withAl(t.leads)}،
        ونسبة الحضور = {withAl(t.visits)} من {withAl(t.bookings)}. «المكالمات» = كل المكالمات اللي اتعملت عليهم. مصاريف الإعلانات مش متسجلة في السيستم فمش ظاهرة هنا.
      </p>
    </section>
  );
}

/** The old LeadToDoctor "داشبورد الميديا": one doctor's leads, bookings and visits over a period, for the media buyer. */
export function MediaDashboard({ userName, backHref, embedded = false }: { userName: string; backHref: string | null; embedded?: boolean }) {
  const t = useTerms();
  const router = useRouter();
  const [doctors, setDoctors] = useState<MediaDoctor[] | null>(null);
  const [doctorId, setDoctorId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [campaigns, setCampaigns] = useState<MediaCampaignsData | null>(null);
  const [campaignsLoading, setCampaignsLoading] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<MediaDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<MediaDoctor[]>('/media/doctors')
      .then((list) => {
        setDoctors(list);
        const first = list.find((d) => d.active && d.firstLeadDay) ?? list[0];
        if (first) setDoctorId(String(first.id));
      })
      .catch((e) => setError(errText(e)));
  }, []);

  useEffect(() => {
    if (!doctorId) return;
    setLoading(true);
    const q = new URLSearchParams({ doctor_id: doctorId, ...(campaignId && { campaign_id: campaignId }), ...(from && { from }), ...(to && { to }) });
    apiRequest<MediaDashboardData>(`/media/dashboard?${q}`)
      .then((d) => {
        setData(d);
        setError(null);
        if (d.from !== from) setFrom(d.from);
        if (d.to !== to) setTo(d.to);
      })
      .catch((e) => setError(errText(e)))
      .finally(() => setLoading(false));
    // from/to are written back from the answer; only a change by the user should refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId, campaignId, from, to]);

  // the campaigns table follows the period the dashboard settled on (and the doctor), never the campaign picked in it
  const period = data ? `${data.from}|${data.to}` : '';
  useEffect(() => {
    if (!doctorId || !data) return;
    setCampaignsLoading(true);
    apiRequest<MediaCampaignsData>(`/media/campaigns?${new URLSearchParams({ doctor_id: doctorId, from: data.from, to: data.to })}`)
      .then((d) => setCampaigns(d))
      .catch((e) => setError(errText(e)))
      .finally(() => setCampaignsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId, period]);

  const doctor = doctors?.find((d) => String(d.id) === doctorId) ?? null;
  const today = data?.today ?? new Date().toISOString().slice(0, 10);
  // one campaign starts at its own first lead; otherwise the doctor's (or the company's)
  const first = campaignId ? data?.firstLeadDay ?? null : doctor?.firstLeadDay ?? data?.firstLeadDay ?? null;
  const campaignName = campaigns?.rows.find((c) => String(c.id) === campaignId)?.name ?? data?.campaign?.name ?? '';
  const scopeName = [doctorId === 'all' ? `كل ${t.units}` : doctor?.name ?? '', campaignName].filter(Boolean).join(' · ');
  const clamp = (d: string) => (first && d < first ? first : d);

  function pickDoctor(id: string) {
    setDoctorId(id);
    setCampaignId('');
    setCampaigns(null);
    setFrom('');
    setTo('');
  }

  /** A campaign from the table or the list: the charts, the weekly report and the export follow it; the period stays. */
  function pickCampaign(id: string) {
    setCampaignId(id);
  }

  async function exportKind(kind: 'all' | 'examined' | 'plan') {
    if (!data) return;
    setExporting(kind);
    try {
      await downloadFile(`/media/export?${new URLSearchParams({ doctor_id: doctorId, ...(campaignId && { campaign_id: campaignId }), from: data.from, to: data.to, kind })}`, `${kind}-${data.from}-${data.to}.xlsx`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setExporting(null);
    }
  }

  async function logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  const statusMax = useMemo(() => Math.max(1, ...(data?.statuses.map((s) => s.n) ?? [1])), [data]);
  const dailyDesc = useMemo(() => (data ? [...data.daily].reverse() : []), [data]);

  return (
    <div className={embedded ? 'md md-embedded' : 'md'} dir="rtl">
      {embedded ? (
        <div className="page-head">
          <div>
            <h1>لوحة الميديا</h1>
            <p className="sub">{t.campaigns} ونتائجها، و{t.leads} و{t.bookings} و{t.visits} لكل {t.unit} أو {t.campaign}، والتقرير الأسبوعي.</p>
          </div>
        </div>
      ) : (
      <header className="md-top">
        <h1>لوحة الميديا</h1>
        <div className="md-top-side">
          <span className="md-user">{userName}</span>
          {backHref && <Link href={backHref} className="md-link">← لوحة التحكم</Link>}
          <button type="button" className="md-btn" onClick={logout}>خروج</button>
        </div>
      </header>
      )}

      <main className="md-main">
        <section className="md-card md-filters">
          <div className="md-row">
            <label className="md-field">
              <span>{withAl(t.unit)}</span>
              <Select value={doctorId} onChange={(e) => pickDoctor(e.target.value)}>
                {!doctors && <option>جاري التحميل…</option>}
                {doctors && doctors.length > 0 && <option value="all">كل {t.units}</option>}
                {doctors?.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? '' : ' (متوقف)'}</option>)}
              </Select>
            </label>
            <label className="md-field">
              <span>{withAl(t.campaign)}</span>
              <Select value={campaignId} onChange={(e) => pickCampaign(e.target.value)}>
                <option value="">كل {t.campaigns}</option>
                {campaignId && !campaigns?.rows.some((c) => String(c.id) === campaignId) && <option value={campaignId}>{campaignName || '…'}</option>}
                {campaigns?.rows.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (متوقفة)'}</option>)}
              </Select>
            </label>
            <label className="md-field">
              <span>من</span>
              <DateField value={from} min={first ?? undefined} max={to || today} onChange={(v) => v && setFrom(clamp(v))} aria-label="من" />
            </label>
            <label className="md-field">
              <span>إلى</span>
              <DateField value={to} min={from || first || undefined} max={today} onChange={(v) => v && setTo(v)} aria-label="إلى" />
            </label>
            <div className="md-quick">
              <button type="button" className="md-btn" onClick={() => { setTo(today); setFrom(clamp(shift(today, -6))); }}>آخر ٧ أيام</button>
              <button type="button" className="md-btn" onClick={() => { setTo(today); setFrom(clamp(shift(today, -29))); }}>آخر ٣٠ يوم</button>
              <button type="button" className="md-btn" disabled={!first} onClick={() => { setTo(today); if (first) setFrom(first); }}>من أول ليد</button>
              <button type="button" className="md-btn primary" disabled={!doctorId} onClick={() => setWeekly(true)}>التقرير الأسبوعي</button>
            </div>
          </div>
          <div className="md-row md-export">
            <span className="md-label">تصدير</span>
            <Select value="xlsx" aria-label="صيغة التصدير" onChange={() => undefined}><option value="xlsx">Excel</option></Select>
            <button type="button" className="md-btn" disabled={!data || !!exporting} onClick={() => exportKind('all')}>{exporting === 'all' ? '…' : 'كل الليدز'}</button>
            <button type="button" className="md-btn" disabled={!data || !!exporting} onClick={() => exportKind('examined')}>{exporting === 'examined' ? '…' : `${t.status_examined} منهم`}</button>
            <button type="button" className="md-btn" disabled={!data || !!exporting} onClick={() => exportKind('plan')}>{exporting === 'plan' ? '…' : 'من بدأوا الخطة العلاجية'}</button>
          </div>
          {first && <p className="md-hint">أول {t.lead} وصل {campaignId ? `من ${withAl(t.campaign)}` : `إلى ${withAl(t.unit)}`} كان يوم {first.split('-').reverse().join('-')}، ولا يمكن اختيار ما قبله.</p>}
        </section>

        {error && <p className="md-error" role="alert">{error}</p>}
        {doctors && doctors.length === 0 && <p className="md-hint md-card">لا يوجد أطباء بعد.</p>}

        {campaigns && <CampaignsTable data={campaigns} selected={campaignId} onPick={pickCampaign} loading={campaignsLoading} />}

        {data && (
          <div className={loading ? 'md-loading' : undefined}>
            {campaignId && (
              <div className="md-scope">
                <span>تعرض الآن: <b>{scopeName}</b></span>
                <button type="button" className="md-btn" onClick={() => pickCampaign('')}>كل {t.campaigns}</button>
              </div>
            )}
            {data.verdict && (
              <section className={`md-verdict ${data.verdict.level}`}>
                <h3>آخر أسبوع ({dm(data.verdict.from)} - {dm(data.verdict.to)}) {data.verdict.label}</h3>
                <ul>
                  {data.verdict.rows.map((r) => (
                    <li key={r.key}>
                      {VERDICT_WORDS[r.key]}: {r.value} مقابل متوسط {fmt(r.average)}
                      {r.change !== null && <> ({r.change > 0 ? '+' : ''}{r.change}%)</>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="md-kpis">
              <div className="md-card md-kpi"><span>ليدز دخلت</span><b className="blue">{data.totals.leads}</b><small>متوسط أسبوعي {fmt(data.totals.weekly.leads)}</small></div>
              <div className="md-card md-kpi"><span>الحجوزات</span><b className="green">{data.totals.bookings}</b><small>متوسط أسبوعي {fmt(data.totals.weekly.bookings)}</small></div>
              <div className="md-card md-kpi"><span>{t.status_examined} في الفترة</span><b className="red">{data.totals.examined}</b><small>متوسط أسبوعي {fmt(data.totals.weekly.examined)}</small></div>
            </div>

            <div className="md-two">
              <section className="md-card">
                <h3>اهتمام الليدز</h3>
                <div className="md-tiles">
                  <div><span>مهتم جداً</span><b>{data.interest.veryInterested}</b></div>
                  <div><span>مهتم</span><b>{data.interest.interested}</b></div>
                  <div><span>غير مهتم</span><b>{data.interest.notInterested}</b></div>
                  <div><span>لم يرد / مغلق</span><b>{data.interest.unreached}</b></div>
                </div>
                <ul className="md-bars">
                  {data.statuses.map((s) => (
                    <li key={s.status}>
                      <span className="md-bar-label">{s.label}</span>
                      <span className="md-bar-track"><i style={{ width: `${s.n ? Math.max(2, (s.n / statusMax) * 100) : 0}%` }} /></span>
                      <span className="md-bar-n">{s.n}</span>
                    </li>
                  ))}
                </ul>
                <p className="md-hint">
                  حالة {data.cohort.leads} ليد وصلوا في هذه الفترة حتى اليوم: {data.cohort.booked} حجزوا و{data.cohort.examined} {t.status_examined}.
                </p>
              </section>
              <section className="md-card">
                <h3>آخر ١٢ أسبوع</h3>
                <AreaChart compact label="ليدز وحجوزات وكشوفات آخر ١٢ أسبوع" xTitle="الأسبوع (آخر أيامه)" points={data.weeks.map((w) => ({ ...w, x: dm(w.to) }))} />
                <p className="md-hint">كل نقطة = ٧ أيام.</p>
              </section>
            </div>

            <section className="md-card">
              <h3>يوم بيوم (عام)</h3>
              <AreaChart label="ليدز وحجوزات وكشوفات يوم بيوم" xTitle="اليوم" points={data.daily.map((d) => ({ ...d, x: dm(d.day) }))} />
              <p className="md-hint">تُحسب {t.visits} في يوم {withAl(t.visit)} نفسه، ولو كان {withAl(t.lead)} قديمًا.</p>
            </section>

            <section className="md-card">
              <h3>الأرقام اليومية (عام)</h3>
              <div className="md-table-wrap md-scroll">
                <table className="md-table">
                  <thead><tr><th>اليوم</th><th>ليدز جديدة</th><th>{t.bookings} (من أي {t.lead})</th><th>{t.status_examined} (من أي {t.lead})</th></tr></thead>
                  <tbody>
                    {dailyDesc.map((d) => (
                      <tr key={d.day}><td>{d.day}</td><td>{d.leads}</td><td>{d.bookings}</td><td>{d.examined}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="md-hint">
                {t.bookings} و{t.visits} هنا هي ما تم في اليوم نفسه ولو وصل الليد قبله. نتائج الليدز في التقرير الأسبوعي أعلاه.
              </p>
            </section>
          </div>
        )}
      </main>

      {weekly && doctorId && <WeeklyReport doctorId={doctorId} campaignId={campaignId} doctorName={scopeName} onClose={() => setWeekly(false)} />}
    </div>
  );
}

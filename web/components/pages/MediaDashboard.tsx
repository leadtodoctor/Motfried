'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import { downloadFile } from '../../lib/download';
import { ApiError, apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';

interface MediaDoctor { id: number; name: string; active: boolean; firstLeadDay: string | null }
interface Tally { leads: number; bookings: number; examined: number }
interface VerdictRow { key: keyof Tally; value: number; average: number; change: number | null }
export interface MediaDashboardData {
  doctor: { id: number; name: string } | null;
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
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'حصلت مشكلة، حاول تاني');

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
            <rect width={160} height={96} rx={10} fill="#2d1b69" opacity={0.94} />
            <text x={148} y={24} textAnchor="end" fill="#fff" fontSize={15} fontWeight={700}>{points[hover].x}</text>
            {SERIES.map((s, k) => (
              <text key={s.key} x={148} y={48 + k * 20} textAnchor="end" fill={s.swatch} fontSize={14}>{`${s.label}: ${points[hover][s.key]}`}</text>
            ))}
          </g>
        </g>
      )}
    </svg>
  );
}

/** The weekly report: the month in four weeks, each with the leads that arrived in it and what became of them by today. */
function WeeklyReport({ doctorId, doctorName, onClose }: { doctorId: string; doctorName: string; onClose: () => void }) {
  const t = useTerms();
  const [month, setMonth] = useState('');
  const [data, setData] = useState<WeeklyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams({ doctor_id: doctorId, ...(month && { month }) });
    apiRequest<WeeklyData>(`/media/weekly?${q}`).then((d) => { setData(d); setError(null); }).catch((e) => setError(errText(e)));
  }, [doctorId, month]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function exportWeek(from: string, to: string) {
    setBusy(from);
    try {
      await downloadFile(`/media/export?${new URLSearchParams({ doctor_id: doctorId, from, to, kind: 'all' })}`, `leads-${from}-${to}.xlsx`);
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
          <span><i style={{ background: '#e8a33a' }} />مهتمين (لسه محجزوش)</span>
          <span><i style={{ background: '#d33b3b' }} />مش مهتمين</span>
          <span><i style={{ background: '#94a3b8' }} />مردّوش</span>
          <span><i style={{ background: '#0f8a6c' }} />حجزوا</span>
        </div>
        {error && <p className="md-error" role="alert">{error}</p>}
        <div className="md-table-wrap">
          <table className="md-table md-weeks">
            <thead>
              <tr><th>الأسبوع</th><th>دخل ليدز</th><th>{t.status_interested} (لسه محجزوش)</th><th>{t.status_not_interested}</th><th>{t.status_no_answer}</th><th>{t.status_booked}</th><th>{t.status_examined}</th><th>بدأوا {t.plan}</th><th>التوزيع</th><th /></tr>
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
                          <span className="md-pill good">لحد دلوقتي</span>
                        </span>
                      ) : w.state === 'running' ? (
                        <span className="md-pill">الأسبوع لسه شغال · يجهز {dm(w.readyOn)}</span>
                      ) : w.state === 'future' ? (
                        <span className="md-pill">لسه مجاش</span>
                      ) : (
                        <span className="md-pill">مفيش ليدز</span>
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
          كل أسبوع بالليدز اللي دخلت فيه بس، وحصل فيهم إيه لحد النهارده، حتى لو حجزوا أو كشفوا بعد ما الأسبوع خلص. النتايج بتظهر بعد ما الأسبوع
          يخلص بـ3 أيام عشان الحجوزات المتأخرة تلحق، وبعدها بتفضل تتحدّث. زرار التصدير بيطلّع ليدز الأسبوع ده.
        </p>
      </div>
    </div>
  );
}

/** The old LeadToDoctor "داشبورد الميديا": one doctor's leads, bookings and visits over a period, for the media buyer. */
export function MediaDashboard({ userName, backHref, embedded = false }: { userName: string; backHref: string | null; embedded?: boolean }) {
  const t = useTerms();
  const router = useRouter();
  const [doctors, setDoctors] = useState<MediaDoctor[] | null>(null);
  const [doctorId, setDoctorId] = useState('');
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
    const q = new URLSearchParams({ doctor_id: doctorId, ...(from && { from }), ...(to && { to }) });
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
  }, [doctorId, from, to]);

  const doctor = doctors?.find((d) => String(d.id) === doctorId) ?? null;
  const today = data?.today ?? new Date().toISOString().slice(0, 10);
  const first = doctor?.firstLeadDay ?? data?.firstLeadDay ?? null;
  const clamp = (d: string) => (first && d < first ? first : d);

  function pickDoctor(id: string) {
    setDoctorId(id);
    setFrom('');
    setTo('');
  }

  async function exportKind(kind: 'all' | 'examined' | 'plan') {
    if (!data) return;
    setExporting(kind);
    try {
      await downloadFile(`/media/export?${new URLSearchParams({ doctor_id: doctorId, from: data.from, to: data.to, kind })}`, `${kind}-${data.from}-${data.to}.xlsx`);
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
            <h1>داشبورد الميديا</h1>
            <p className="sub">{t.leads} و{t.bookings} و{t.visits} لكل {t.unit}، والتقرير الأسبوعي.</p>
          </div>
        </div>
      ) : (
      <header className="md-top">
        <h1>داشبورد الميديا</h1>
        <div className="md-top-side">
          <span className="md-user">{userName}</span>
          {backHref && <Link href={backHref} className="md-link">← الداشبورد</Link>}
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
                {doctors?.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? '' : ' (متوقف)'}</option>)}
              </Select>
            </label>
            <label className="md-field">
              <span>من</span>
              <input type="date" value={from} min={first ?? undefined} max={to || today} onChange={(e) => e.target.value && setFrom(clamp(e.target.value))} />
            </label>
            <label className="md-field">
              <span>إلى</span>
              <input type="date" value={to} min={from || first || undefined} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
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
            <button type="button" className="md-btn" disabled={!data || !!exporting} onClick={() => exportKind('plan')}>{exporting === 'plan' ? '…' : 'اللي بدأوا الخطة العلاجية'}</button>
          </div>
          {first && <p className="md-hint">أول {t.lead} دخل لـ{withAl(t.unit)} ده يوم {first.split('-').reverse().join('-')} - مينفعش تختار قبله.</p>}
        </section>

        {error && <p className="md-error" role="alert">{error}</p>}
        {doctors && doctors.length === 0 && <p className="md-hint md-card">مفيش دكاترة في الشركة لسه.</p>}

        {data && (
          <div className={loading ? 'md-loading' : undefined}>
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
              <div className="md-card md-kpi"><span>حجوزات اتعملت</span><b className="green">{data.totals.bookings}</b><small>متوسط أسبوعي {fmt(data.totals.weekly.bookings)}</small></div>
              <div className="md-card md-kpi"><span>{t.status_examined} في الفترة</span><b className="red">{data.totals.examined}</b><small>متوسط أسبوعي {fmt(data.totals.weekly.examined)}</small></div>
            </div>

            <div className="md-two">
              <section className="md-card">
                <h3>اهتمام الليدز</h3>
                <div className="md-tiles">
                  <div><span>مهتم جداً</span><b>{data.interest.veryInterested}</b></div>
                  <div><span>مهتم</span><b>{data.interest.interested}</b></div>
                  <div><span>غير مهتم</span><b>{data.interest.notInterested}</b></div>
                  <div><span>مردش / مقفول</span><b>{data.interest.unreached}</b></div>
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
                  حالة الـ{data.cohort.leads} ليد اللي دخلوا في الفترة دي النهارده. منهم {data.cohort.booked} حجزوا و{data.cohort.examined} {t.status_examined} (في أي يوم).
                </p>
              </section>
              <section className="md-card">
                <h3>آخر ١٢ أسبوع</h3>
                <AreaChart compact label="ليدز وحجوزات وكشوفات آخر ١٢ أسبوع" xTitle="الأسبوع (آخر يوم فيه)" points={data.weeks.map((w) => ({ ...w, x: dm(w.to) }))} />
                <p className="md-hint">كل نقطة = ٧ أيام.</p>
              </section>
            </div>

            <section className="md-card">
              <h3>يوم بيوم (عام)</h3>
              <AreaChart label="ليدز وحجوزات وكشوفات يوم بيوم" xTitle="اليوم" points={data.daily.map((d) => ({ ...d, x: dm(d.day) }))} />
              <p className="md-hint">{t.visits} بتتحسب يوم {withAl(t.visit)} نفسه، حتى لو {withAl(t.lead)} قديم.</p>
            </section>

            <section className="md-card">
              <h3>الأرقام اليومية (عام)</h3>
              <div className="md-table-wrap md-scroll">
                <table className="md-table">
                  <thead><tr><th>اليوم</th><th>ليدز دخلت</th><th>{t.bookings} اتعملت (من أي {t.lead})</th><th>{t.status_examined} اليوم ده (من أي {t.lead})</th></tr></thead>
                  <tbody>
                    {dailyDesc.map((d) => (
                      <tr key={d.day}><td>{d.day}</td><td>{d.leads}</td><td>{d.bookings}</td><td>{d.examined}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="md-hint">
                {t.bookings} و{t.visits} هنا هي اللي حصلت في اليوم ده، حتى لو الليد دخل قبلها بأيام - مش نتيجة ليدز اليوم نفسه. نتيجة الليدز (دخلوا وحصل فيهم إيه) في التقرير الأسبوعي فوق.
              </p>
            </section>
          </div>
        )}
      </main>

      {weekly && doctorId && <WeeklyReport doctorId={doctorId} doctorName={doctor?.name ?? ''} onClose={() => setWeekly(false)} />}
    </div>
  );
}

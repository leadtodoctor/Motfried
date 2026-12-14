'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CampaignStats } from '../../lib/campaigns';
import { apiRequest } from '../../lib/http';
import { readTerms, withAl } from '../../lib/terms';

const EASE = [0.23, 1, 0.32, 1] as const;
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const dayLabel = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`;
};
const fmt = (n: number) => n.toLocaleString('ar-EG-u-nu-latn');
type Range = 'all' | '7' | '30';

function useCountUp(value: number, duration = 900) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  useEffect(() => {
    if (reduce) return setShown(value);
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduce]);
  return shown;
}

/** The campaign's results page (/campaign/:slug): a password, then counts only, refreshed every two minutes. */
export function CampaignResultsView({ slug }: { slug: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<CampaignStats | null>(null);
  const [range, setRange] = useState<Range>('all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (tk: string, r: Range) => {
      const today = new Date();
      const from = r === 'all' ? '' : new Date(today.getTime() - (Number(r) - 1) * 86400000).toISOString().slice(0, 10);
      const res = await fetch(`/api/campaign-results/${encodeURIComponent(slug)}/stats${from ? `?from=${from}` : ''}`, { headers: { authorization: `Bearer ${tk}` }, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.message || 'حدث خطأ');
      setData(json as CampaignStats);
    },
    [slug],
  );

  useEffect(() => {
    if (!token) return;
    const tick = setInterval(() => void load(token, range).catch(() => undefined), 120_000);
    return () => clearInterval(tick);
  }, [token, range, load]);

  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const password = String(new FormData(e.currentTarget).get('password') || '');
      const r = await apiRequest<{ token: string }>(`/campaign-results/${encodeURIComponent(slug)}/login`, { method: 'POST', body: { password } });
      await load(r.token, range);
      setToken(r.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  async function pick(r: Range) {
    if (!token) return;
    setRange(r);
    setBusy(true);
    try {
      await load(token, r);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  if (!token || !data) {
    return (
      <div id="login-view">
        <motion.div className="login-card cr-login" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }}>
          <span className="cr-login-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="m7 15 4-4 3 3 5-6" /></svg>
          </span>
          <h2>نتائج الحملة</h2>
          <p>أدخل كلمة المرور التي أُرسلت إليك لعرض نتائج الحملة.</p>
          <form onSubmit={login} style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="cr-pass">كلمة المرور</label>
              <input id="cr-pass" name="password" type="password" required autoComplete="current-password" autoFocus />
            </div>
            <AnimatePresence>{error && <motion.p role="alert" className="cw-error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{error}</motion.p>}</AnimatePresence>
            <button type="submit" className="primary" disabled={busy} style={{ height: 44 }}>{busy ? 'جارٍ الدخول…' : 'عرض النتائج'}</button>
          </form>
        </motion.div>
      </div>
    );
  }

  return <Board data={data} range={range} onRange={pick} busy={busy} error={error} />;
}

function Board({ data, range, onRange, busy, error }: { data: CampaignStats; range: Range; onRange: (r: Range) => void; busy: boolean; error: string | null }) {
  const { totals: T, rates: R } = data;
  const t = readTerms(data.terms);
  const funnel = [
    { key: 'leads', label: 'الليدز', value: T.leads },
    { key: 'called', label: 'تم الاتصال بهم', value: T.called },
    { key: 'reached', label: 'تم التواصل معهم', value: T.reached },
    { key: 'booked', label: 'حجزوا', value: T.booked },
    { key: 'attended', label: 'حضروا', value: T.attended },
  ];
  const max = Math.max(1, ...funnel.map((f) => f.value));

  return (
    <div className="cr-board">
      <motion.header className="cr-head" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
        <div>
          <small>{data.doctor ? `نتائج ${data.doctor.name} في الحملة` : 'نتائج الحملة'}</small>
          <h1>{data.campaign.name}</h1>
          <p>
            {data.campaign.service ? `${data.campaign.service} · ` : ''}من {dayLabel(data.period.from)} إلى {dayLabel(data.period.to)}
          </p>
        </div>
        <div className="cw-seg cr-range" role="tablist" aria-label="الفترة">
          {(
            [
              ['all', 'من البداية'],
              ['30', 'آخر 30 يومًا'],
              ['7', 'آخر 7 أيام'],
            ] as [Range, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? 'on' : ''} onClick={() => onRange(k)} disabled={busy}>
              {range === k && <motion.span layoutId="cr-range-pill" className="cw-seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span>{label}</span>
            </button>
          ))}
        </div>
      </motion.header>
      {error && <p className="cw-error" role="alert">{error}</p>}
      {data.campaignTotals && (
        <p className="cr-context">
          إجمالي الحملة في نفس الفترة: <b>{fmt(data.campaignTotals.leads)}</b> ليد و<b>{fmt(data.campaignTotals.booked)}</b> حجز لكل الأطباء. الأرقام أدناه تخصّك أنت.
        </p>
      )}

      <div className="cr-kpis">
        <Kpi label={data.doctor ? 'ليدز حُجزت أو تابعة لك' : 'إجمالي الليدز'} value={T.leads} i={0} />
        <Kpi label="الحجوزات" value={T.booked} sub={`${R.booked}% من الليدز`} i={1} tone="violet" />
        <Kpi label="الحضور" value={T.attended} sub={`${R.attended}% من الحجوزات`} i={2} tone="teal" />
        {T.won > 0 && T.plans === 0 ? (
          <Kpi label="تمّوا بنجاح" value={T.won} sub={`${R.won}% من الليدز`} i={3} tone="amber" />
        ) : (
          <Kpi label="بدأوا خطة علاج" value={T.plans} sub={`${R.plans}% من الحضور`} i={3} tone="amber" />
        )}
      </div>

      <div className="cr-grid">
        <section className="card cr-card">
          <h3>مسار العملاء</h3>
          <div className="cr-funnel">
            {funnel.map((f, i) => (
              <div key={f.key} className="cr-funnel-row">
                <span className="cr-funnel-label">{f.label}</span>
                <div className="cr-funnel-bar">
                  <motion.span initial={{ width: 0 }} animate={{ width: `${Math.max(2, (f.value / max) * 100)}%` }} transition={{ duration: 0.8, delay: 0.15 + i * 0.08, ease: EASE }} />
                </div>
                <b>{fmt(f.value)}</b>
              </div>
            ))}
          </div>
          <div className="cr-mini">
            <span>لم يُتصل بهم بعد: <b>{fmt(T.waiting)}</b></span>
            <span>لم يردّوا: <b>{fmt(T.unreachable)}</b></span>
            <span>غير مهتمين: <b>{fmt(T.notInterested)}</b></span>
            <span>لم يحضروا: <b>{fmt(T.noShow)}</b></span>
            <span>ألغوا: <b>{fmt(T.cancelled)}</b></span>
          </div>
        </section>

        <section className="card cr-card">
          <h3>يومًا بيوم</h3>
          <DailyChart series={data.series} />
        </section>
      </div>

      {data.statuses.some((s) => s.count > 0) && <StatusesCard statuses={data.statuses} total={T.leads} />}

      {data.doctors.length > 0 && (
        <section className="card cr-card">
          <h3>{t.bookings} حسب {withAl(t.unit)}</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{withAl(t.unit)}</th><th>{t.bookings}</th><th>الحضور</th><th>نسبة الحضور</th></tr></thead>
              <tbody>
                {data.doctors.map((d, i) => (
                  <motion.tr key={d.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 + i * 0.04 }}>
                    <td>{d.name}</td><td>{fmt(d.booked)}</td><td>{fmt(d.attended)}</td><td>{d.booked ? Math.round((d.attended / d.booked) * 100) : 0}%</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="cr-foot">تُحدَّث الأرقام تلقائيًا كل دقيقتين · آخر تحديث {new Date(data.generatedAt).toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}</p>
    </div>
  );
}

/** How the last call ended, in the company's own statuses (its words, its colours, its order). */
function StatusesCard({ statuses, total }: { statuses: CampaignStats['statuses']; total: number }) {
  const max = Math.max(1, ...statuses.map((s) => s.count));
  return (
    <section className="card cr-card">
      <h3>نتيجة آخر مكالمة</h3>
      <div className="cr-statuses">
        {statuses.map((s, i) => (
          <div key={s.id} className="cr-status-row" style={{ ['--c' as string]: s.color ?? undefined }}>
            <span className="cr-status-name"><i />{s.label}</span>
            <div className="cr-funnel-bar">
              <motion.span initial={{ width: 0 }} animate={{ width: `${s.count ? Math.max(2, (s.count / max) * 100) : 0}%` }} transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: EASE }} />
            </div>
            <b>
              {fmt(s.count)}
              <small>{total ? `${Math.round((s.count / total) * 100)}%` : ''}</small>
            </b>
          </div>
        ))}
      </div>
    </section>
  );
}

function Kpi({ label, value, sub, i, tone }: { label: string; value: number; sub?: string; i: number; tone?: string }) {
  const shown = useCountUp(value);
  return (
    <motion.div className={`card cr-kpi${tone ? ` ${tone}` : ''}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.05 + i * 0.07, ease: EASE }} whileHover={{ y: -3 }}>
      <small>{label}</small>
      <b>{fmt(shown)}</b>
      {sub && <span>{sub}</span>}
    </motion.div>
  );
}

/** Leads and bookings per day: two bar series, scaled to the busiest day; the last 60 days at most stay readable. */
function DailyChart({ series }: { series: CampaignStats['series'] }) {
  const days = useMemo(() => series.slice(-60), [series]);
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(1, ...days.map((d) => d.leads));
  if (!days.length) return <p className="hint">لا توجد بيانات بعد.</p>;
  const h = 170;
  const w = Math.max(320, days.length * 14);
  const bw = w / days.length;
  const cur = hover !== null ? days[hover] : days[days.length - 1];
  return (
    <div className="cr-chart">
      <div className="cr-chart-legend">
        <span><i className="l" />ليدز</span>
        <span><i className="b" />حجوزات</span>
        <span className="cr-chart-day">{dayLabel(cur.day)}: {fmt(cur.leads)} ليد · {fmt(cur.booked)} حجز · {fmt(cur.attended)} حضور</span>
      </div>
      <div className="cr-chart-scroll">
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" role="img" aria-label="الليدز والحجوزات يوميًا" onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => {
            const lh = (d.leads / top) * (h - 10);
            const bh = (d.booked / top) * (h - 10);
            const x = w - (i + 1) * bw; // right-to-left: the first day on the right
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)}>
                <rect x={x} y={0} width={bw} height={h} fill="transparent" />
                <motion.rect x={x + bw * 0.14} width={bw * 0.72} rx={Math.min(4, bw / 4)} className={`cr-bar-l${hover === i ? ' on' : ''}`} initial={{ y: h, height: 0 }} animate={{ y: h - lh, height: lh }} transition={{ duration: 0.6, delay: Math.min(i, 40) * 0.012, ease: EASE }} />
                <motion.rect x={x + bw * 0.3} width={bw * 0.4} rx={Math.min(3, bw / 5)} className="cr-bar-b" initial={{ y: h, height: 0 }} animate={{ y: h - bh, height: bh }} transition={{ duration: 0.6, delay: 0.2 + Math.min(i, 40) * 0.012, ease: EASE }} />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

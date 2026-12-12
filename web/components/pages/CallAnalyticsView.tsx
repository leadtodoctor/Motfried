'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { downloadFile } from '../../lib/download';
import { apiRequest } from '../../lib/http';
import { withAl, type Terms } from '../../lib/terms';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';

interface Kpi { total: number; outgoing: number; incoming: number; missed: number; answered: number; unanswered: number; uniqueNumbers: number; totalDuration: number; avgDuration: number; answerRate: number; withRecording: number; withoutRecording: number; unmatched: number; bookings: number }
interface SetterRow { userId: string; name: string; total: number; outgoing: number; incoming: number; missed: number; answered: number; unanswered: number; talkSeconds: number; avgDuration: number; answerRate: number; uniqueLeads: number; callsPerActiveHour: number; bookings: number; conversion: number; recordingCoverage: number; leadsReceived: number; leadsBooked: number; leadsExamined: number; leadsPlanStarted: number; examToPlan: number }
interface Hourly { hour: number; outgoing: number; answered: number; answerRate: number }
interface Analytics { from: string; to: string; truncated: boolean; kpi: Kpi; previous: { from: string; to: string; kpi: Kpi } | null; hourly: Hourly[]; bestHour: { hour: number; answerRate: number; outgoing: number; minCalls: number } | null; byDay: { day: string; total: number; answered: number; missed: number; unanswered: number }[]; byHour: number[]; heatmap: number[][]; setters: SetterRow[]; definitions: Record<string, string> }
interface Device { userId: string; name: string; state: string; appVersion: string | null; androidSdk: number | null; device: string | null; callLogPermission: boolean | null; audioPermission: boolean | null; notificationPermission: boolean | null; recordingSupport: string | null; pendingRecordings: number; lastSyncAt: number | null; lastSyncError: string | null; batteryRestricted?: boolean | null; backgroundSyncAt?: number | null; lastCallSync: string | null; reportedAt: string | null }

const EASE = [0.23, 1, 0.32, 1] as const;
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const num = (n: number) => n.toLocaleString('en-US');
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
function dur(sec: number) {
  if (!sec) return '0 د';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h} س ${m} د` : m ? `${m} د ${s} ث` : `${s} ث`;
}
const shift = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ANDROID: Record<number, string> = { 26: '8.0', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16' };

const RANKS: { key: keyof SetterRow; label: string }[] = [
  { key: 'total', label: 'عدد المكالمات' },
  { key: 'answerRate', label: 'نسبة الرد' },
  { key: 'bookings', label: 'الحجوزات' },
  { key: 'conversion', label: 'التحويل إلى حجز' },
  { key: 'talkSeconds', label: 'مدة المكالمات' },
  { key: 'uniqueLeads', label: 'ليدز تحدّث معها' },
  { key: 'leadsReceived', label: 'الليدز المستلمة' },
  { key: 'leadsBooked', label: 'الليدز التي حجزت' },
  { key: 'leadsExamined', label: 'الليدز التي حضرت الكشف' },
  { key: 'leadsPlanStarted', label: 'الليدز التي بدأت الخطة العلاجية' },
  { key: 'examToPlan', label: 'نسبة التحويل من الكشف إلى الخطة العلاجية' },
];

/** The performance table's columns, in order. Each metric shows once: the column the
 *  table is sorted by is tinted instead of being repeated as an extra column. */
const PERF_COLS: { key: string; label: string; sort?: keyof SetterRow; wide?: boolean; cell: (r: SetterRow) => string }[] = [
  { key: 'total', label: 'عدد المكالمات', sort: 'total', cell: (r) => num(r.total) },
  { key: 'answered', label: 'مُجابة', cell: (r) => num(r.answered) },
  { key: 'answerRate', label: 'نسبة الرد', sort: 'answerRate', cell: (r) => `${r.answerRate}%` },
  { key: 'talkSeconds', label: 'مدة المكالمات', sort: 'talkSeconds', cell: (r) => dur(r.talkSeconds) },
  { key: 'avgDuration', label: 'المتوسط', cell: (r) => dur(r.avgDuration) },
  { key: 'callsPerActiveHour', label: 'مكالمات/ساعة عمل', cell: (r) => String(r.callsPerActiveHour) },
  { key: 'uniqueLeads', label: 'ليدز تحدّث معها', sort: 'uniqueLeads', cell: (r) => num(r.uniqueLeads) },
  { key: 'bookings', label: 'الحجوزات', sort: 'bookings', cell: (r) => num(r.bookings) },
  { key: 'conversion', label: 'التحويل', sort: 'conversion', cell: (r) => `${r.conversion}%` },
  { key: 'recordingCoverage', label: 'تغطية التسجيل', cell: (r) => `${r.recordingCoverage}%` },
  { key: 'leadsReceived', label: 'الليدز المستلمة', sort: 'leadsReceived', cell: (r) => num(r.leadsReceived ?? 0) },
  { key: 'leadsBooked', label: 'الليدز التي حجزت', sort: 'leadsBooked', cell: (r) => num(r.leadsBooked ?? 0) },
  { key: 'leadsExamined', label: 'الليدز التي حضرت الكشف', sort: 'leadsExamined', wide: true, cell: (r) => num(r.leadsExamined ?? 0) },
  { key: 'leadsPlanStarted', label: 'الليدز التي بدأت الخطة العلاجية', sort: 'leadsPlanStarted', wide: true, cell: (r) => num(r.leadsPlanStarted ?? 0) },
  { key: 'examToPlan', label: 'نسبة التحويل من الكشف إلى الخطة العلاجية', sort: 'examToPlan', wide: true, cell: (r) => `${r.examToPlan ?? 0}%` },
];

const STATE: Record<string, { label: string; tone: string }> = {
  READY: { label: 'جاهز', tone: 'good' },
  PERMISSION_REQUIRED: { label: 'يحتاج إذن سجل المكالمات', tone: 'bad' },
  BATTERY_RESTRICTED: { label: 'البطارية تقيّد التطبيق', tone: 'bad' },
  SYNC_PENDING: { label: 'تسجيلات بانتظار الرفع', tone: 'warn' },
  SYNC_FAILED: { label: 'فشلت المزامنة', tone: 'bad' },
  RECORDING_ACCESS_UNAVAILABLE: { label: 'التسجيلات غير متاحة', tone: 'warn' },
  UNSUPPORTED: { label: 'غير مدعوم', tone: 'bad' },
  INACTIVE: { label: 'غير نشط (أكثر من 3 أيام)', tone: 'muted' },
  NO_REPORT: { label: 'لم يرسل تقريرًا بعد', tone: 'muted' },
};
const SUPPORT: Record<string, string> = {
  fullySupported: 'مدعوم بالكامل',
  partiallySupported: 'جزئي (بدون إذن الملفات الصوتية)',
  manualSelectionRequired: 'اختيار يدوي فقط',
  unsupported: 'غير مدعوم',
};
const DEF_LABEL: Record<string, string> = { bestHour: 'أفضل وقت للاتصال', total: 'كل المكالمات', answered: 'مُجابة', unanswered: 'دون رد', answerRate: 'نسبة الرد', avgDuration: 'متوسط المدة', withRecording: 'بتسجيل', unmatched: 'غير مطابقة', conversion: 'التحويل', leadsReceived: 'الليدز المستلمة', leadsBooked: 'الليدز التي حجزت', leadsExamined: 'الليدز التي حضرت الكشف', leadsPlanStarted: 'الليدز التي بدأت الخطة العلاجية', examToPlan: 'نسبة التحويل من الكشف إلى الخطة العلاجية' };

/** Single-series bars with a hover tooltip; the y axis starts at zero. */
function Bars({ values, labels, label, tip, height = 180 }: { values: number[]; labels: string[]; label: string; tip: (i: number) => string; height?: number }) {
  const reduce = useReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const every = Math.max(1, Math.ceil(values.length / 12));
  return (
    <div className="ca-bars" role="img" aria-label={label}>
      <div className="ca-bars-plot" style={{ height }}>
        {values.map((v, i) => (
          <div key={i} className="ca-bar-slot" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={tip(i)}>
            <motion.span className={`ca-bar${hover === i ? ' on' : ''}`} initial={reduce ? false : { height: 0 }} animate={{ height: `${(v / max) * 100}%` }} transition={{ duration: 0.5, delay: Math.min(i, 30) * 0.012, ease: EASE }} />
            {hover === i && <span className={`ca-tip${i < values.length / 3 ? ' start' : i >= (values.length * 2) / 3 ? ' end' : ''}`}>{tip(i)}</span>}
          </div>
        ))}
      </div>
      <div className="ca-bars-x" aria-hidden="true">
        {labels.map((l, i) => <span key={i}>{i % every === 0 ? l : ''}</span>)}
      </div>
    </div>
  );
}

/** Weekday × hour, one hue from light to dark. */
function Heatmap({ grid }: { grid: number[][] }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...grid.flat());
  return (
    <div className="ca-heat-wrap">
      <div className="ca-heat" role="table" aria-label="نشاط المكالمات حسب اليوم والساعة">
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h} className="ca-heat-h">{h % 3 === 0 ? h : ''}</span>)}
        {grid.map((row, d) => (
          <div key={d} role="row" style={{ display: 'contents' }}>
            <span className="ca-heat-d">{DAYS[d]}</span>
            {row.map((v, h) => (
              <span
                key={h}
                role="cell"
                className="ca-heat-c"
                style={{ ['--a' as string]: v ? 0.12 + (v / max) * 0.88 : 0 }}
                onMouseEnter={() => setHover(`${DAYS[d]} الساعة ${h}:00 — ${num(v)} مكالمة`)}
                onMouseLeave={() => setHover(null)}
                title={`${DAYS[d]} ${h}:00 — ${v}`}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="ca-heat-note">{hover ?? 'كلما كان المربع أغمق زادت المكالمات في هذه الساعة.'}</p>
    </div>
  );
}

function DeviceHealth() {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiRequest<Device[]>('/call-analytics/devices').then(setRows).catch((e) => setError(e instanceof Error ? e.message : 'حدث خطأ'));
  }, []);
  if (error) return <p className="ca-error" role="alert">{error}</p>;
  if (!rows) return <p className="hint">جارٍ التحميل…</p>;
  if (!rows.length) return <div className="empty"><strong>لا يوجد موظفو Call Center نشطون</strong>أضف الموظفين من صفحة الحسابات.</div>;
  const yes = (v: boolean | null) => (v == null ? <span className="ca-dim">—</span> : v ? <span className="ca-ok">✓</span> : <span className="ca-no">✕</span>);
  const ago = (iso: string | null) => {
    if (!iso) return '—';
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 60 ? `منذ ${m} دقيقة` : m < 1440 ? `منذ ${Math.round(m / 60)} ساعة` : `منذ ${Math.round(m / 1440)} يوم`;
  };
  const counts = rows.reduce<Record<string, number>>((a, r) => ({ ...a, [r.state]: (a[r.state] ?? 0) + 1 }), {});
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="ca-states">
        {Object.entries(counts).map(([k, n]) => <span key={k} className={`ca-pill ${STATE[k]?.tone ?? 'muted'}`}>{STATE[k]?.label ?? k}: <b>{n}</b></span>)}
      </div>
      <p className="hint" style={{ margin: 0 }}>يرسل كل هاتف حالته عند فتح التطبيق (مرة كل 10 دقائق على الأكثر)، ويرفع مكالماته في الخلفية كل 15 دقيقة تقريبًا ما لم تقيّده البطارية. لا تظهر حالة «جاهز» إلا بعد أن يُثبت الهاتف إذن سجل المكالمات ووجود تسجيلات مكالمات عليه. لا يُجمع IMEI ولا الرقم التسلسلي.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>الموظف</th><th>الحالة</th><th>الهاتف</th><th>Android</th><th>إصدار التطبيق</th><th>سجل المكالمات</th><th>الملفات الصوتية</th><th>الإشعارات</th><th>التسجيلات</th><th>بانتظار الرفع</th><th>البطارية</th><th>مزامنة في الخلفية</th><th>آخر تقرير</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td><b>{r.name}</b>{r.lastSyncError && <div className="ca-err-line">{r.lastSyncError}</div>}</td>
                <td><span className={`ca-pill ${STATE[r.state]?.tone ?? 'muted'}`}>{STATE[r.state]?.label ?? r.state}</span></td>
                <td>{r.device ?? '—'}</td>
                <td dir="ltr">{r.androidSdk ? ANDROID[r.androidSdk] ?? `SDK ${r.androidSdk}` : '—'}</td>
                <td dir="ltr">{r.appVersion ?? '—'}</td>
                <td>{yes(r.callLogPermission)}</td>
                <td>{yes(r.audioPermission)}</td>
                <td>{yes(r.notificationPermission)}</td>
                <td>{r.recordingSupport ? SUPPORT[r.recordingSupport] ?? r.recordingSupport : '—'}</td>
                <td>{num(r.pendingRecordings)}</td>
                <td>{r.batteryRestricted == null ? '—' : r.batteryRestricted ? 'مقيّدة' : 'حرّة'}</td>
                <td>{r.backgroundSyncAt ? ago(new Date(r.backgroundSyncAt).toISOString()) : '—'}</td>
                <td>{ago(r.reportedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * تحليلات المكالمات: the calls the Setters' phones already sync, their recordings and the bookings, for a period.
 * Every number comes from /api/call-analytics; nothing is estimated. A second tab shows each phone's health.
 */
export function CallAnalyticsView({ terms: t }: { terms: Terms }) {
  const reduce = useReducedMotion();
  const today = cairoToday();
  const [tab, setTab] = useState<'calls' | 'devices'>('calls');
  const [from, setFrom] = useState(shift(today, -6));
  const [to, setTo] = useState(today);
  const [repId, setRepId] = useState('');
  const [direction, setDirection] = useState('');
  const [recording, setRecording] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [rank, setRank] = useState<keyof SetterRow>('total');
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reps, setReps] = useState<{ id: string; name: string }[]>([]);
  const [campaigns, setCampaigns] = useState<{ id: number; name: string }[]>([]);
  const [showDefs, setShowDefs] = useState(false);
  const [compare, setCompare] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    apiRequest<{ id: number; name: string }[]>('/campaigns').then(setCampaigns).catch(() => setCampaigns([]));
  }, []);

  const query = useMemo(() => {
    const p = new URLSearchParams({ from, to });
    if (repId) p.set('repId', repId);
    if (direction) p.set('direction', direction);
    if (recording) p.set('recording', recording);
    if (campaignId) p.set('campaignId', campaignId);
    return p.toString();
  }, [from, to, repId, direction, recording, campaignId]);
  const dataQuery = compare ? `${query}&compare=1` : query;

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await apiRequest<Analytics>(`/call-analytics?${dataQuery}`);
      setData(d);
      // the Setter menu keeps everyone seen so far, so filtering by one Setter keeps the others selectable
      setReps((old) => {
        const m = new Map(old.map((r) => [r.id, r.name]));
        d.setters.forEach((s) => m.set(s.userId, s.name));
        return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }, [dataQuery]);
  useEffect(() => { if (tab === 'calls') load(); }, [load, tab]);

  const preset = (days: number) => { setTo(today); setFrom(shift(today, -(days - 1))); };
  async function exportCsv() {
    setExporting(true);
    try { await downloadFile(`/call-analytics/export?${query}`, `call-analytics-${from}-${to}.csv`); } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر التصدير'); } finally { setExporting(false); }
  }

  const k = data?.kpi;
  const ranked = useMemo(() => (data ? [...data.setters].sort((a, b) => Number(b[rank]) - Number(a[rank])) : []), [data, rank]);
  const tiles: { label: string; value: string; sub?: string; tone: string; def?: string; key?: keyof Kpi; good?: 'up' | 'down' }[] = k ? [
    { label: 'كل المكالمات', value: num(k.total), sub: `${num(k.uniqueNumbers)} رقم مختلف`, tone: 'brand', def: 'total', key: 'total', good: 'up' },
    { label: 'صادرة', value: num(k.outgoing), sub: `${num(k.unanswered)} دون رد`, tone: 'brand', key: 'outgoing', good: 'up' },
    { label: 'واردة', value: num(k.incoming), tone: 'brand', key: 'incoming' },
    { label: 'فائتة', value: num(k.missed), tone: 'bad', key: 'missed', good: 'down' },
    { label: 'مُجابة', value: num(k.answered), sub: `نسبة الرد ${k.answerRate}%`, tone: 'good', def: 'answerRate', key: 'answerRate', good: 'up' },
    { label: 'مدة المكالمات', value: dur(k.totalDuration), sub: `المتوسط ${dur(k.avgDuration)}`, tone: 'brand', def: 'avgDuration', key: 'totalDuration' },
    { label: 'بتسجيل', value: num(k.withRecording), sub: `${num(k.withoutRecording)} مُجابة بلا تسجيل`, tone: 'good', def: 'withRecording', key: 'withRecording', good: 'up' },
    { label: 'غير مطابقة لليد', value: num(k.unmatched), sub: 'رقم غير موجود في الشركة', tone: 'warn', def: 'unmatched', key: 'unmatched', good: 'down' },
    { label: t.bookings, value: num(k.bookings), sub: 'سجّلها الـ Call Center في الفترة', tone: 'good', def: 'bookings', key: 'bookings', good: 'up' },
  ] : [];
  const prev = data?.previous?.kpi;
  /** The change against the previous period; answerRate moves in points, everything else in percent. */
  const delta = (key?: keyof Kpi, good?: 'up' | 'down') => {
    if (!k || !prev || !key) return null;
    const a = k[key], b = prev[key];
    if (key === 'answerRate') {
      const d = Math.round((a - b) * 10) / 10;
      return { text: `${d > 0 ? '+' : ''}${d}`, unit: ' نقطة', dir: Math.sign(d), good };
    }
    if (!b) return a ? { text: '', unit: 'جديد', dir: 1, good } : null;
    const d = Math.round(((a - b) / b) * 100);
    return { text: `${d > 0 ? '+' : ''}${d}%`, unit: '', dir: Math.sign(d), good };
  };

  return (
    <div className="ca">
      <div className="ca-tabs" role="tablist">
        {([['calls', 'تحليلات المكالمات'], ['devices', 'صحة الأجهزة']] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>
            {tab === key && <motion.span layoutId="ca-tab" className="ca-tab-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span>{label}</span>
          </button>
        ))}
      </div>

      {tab === 'devices' ? <DeviceHealth /> : (
        <>
          <section className="card ca-filters">
            <div className="ca-presets">
              {([[1, 'اليوم'], [7, '7 أيام'], [30, '30 يومًا'], [90, '90 يومًا']] as const).map(([n, l]) => (
                <button key={n} type="button" className={from === shift(today, -(n - 1)) && to === today ? 'on' : ''} onClick={() => preset(n)}>{l}</button>
              ))}
            </div>
            <div className="ca-f"><span>من</span><DateField value={from} max={to} onChange={setFrom} aria-label="من" /></div>
            <div className="ca-f"><span>إلى</span><DateField value={to} min={from} max={today} onChange={setTo} aria-label="إلى" /></div>
            <label className="ca-f"><span>Call Center</span>
              <Select value={repId} onChange={(e) => setRepId(e.target.value)}><option value="">الكل</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
            </label>
            <label className="ca-f"><span>النوع</span>
              <Select value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="">الكل</option><option value="outbound">صادرة</option><option value="inbound">واردة</option><option value="missed">فائتة</option><option value="answered">مُجابة</option><option value="unanswered">صادرة دون رد</option>
              </Select>
            </label>
            <label className="ca-f"><span>التسجيل</span>
              <Select value={recording} onChange={(e) => setRecording(e.target.value)}><option value="">الكل</option><option value="with">بتسجيل</option><option value="without">مُجابة بلا تسجيل</option></Select>
            </label>
            <label className="ca-f"><span>{withAl(t.campaign)}</span>
              <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}><option value="">الكل</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </label>
            <button type="button" className="ca-export" onClick={exportCsv} disabled={exporting || !data}>{exporting ? 'جارٍ التصدير…' : 'تصدير CSV'}</button>
          </section>

          {error && <p className="ca-error" role="alert">{error}</p>}
          {data?.truncated && <p className="ca-warn">الفترة كبيرة جدًا؛ حُسبت الأرقام من أول 200,000 مكالمة فقط. ضيّق الفترة للحصول على أرقام كاملة.</p>}

          {!data && !error && <p className="hint">جارٍ التحميل…</p>}
          {data && (
            <div className={`ca-body${busy ? ' busy' : ''}`}>
              <div className="ca-kpis">
                {tiles.map((x, i) => (
                  <motion.div key={x.label} className={`ca-kpi ${x.tone}`} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: i * 0.03, ease: EASE }} title={x.def ? data.definitions[x.def] : undefined}>
                    <span className="ca-kpi-l">{x.label}</span>
                    <b>{x.value}</b>
                    {x.sub && <small>{x.sub}</small>}
                    {(() => {
                      const d = delta(x.key, x.good);
                      if (!d) return null;
                      const tone = d.dir === 0 || !d.good ? 'flat' : (d.dir > 0) === (d.good === 'up') ? 'up' : 'down';
                      return <span className={`ca-delta ${tone}`} title={`مقارنة بالفترة ${dm(data.previous!.from)} – ${dm(data.previous!.to)}`}>{d.dir > 0 ? '▲' : d.dir < 0 ? '▼' : '•'} <bdi dir="ltr">{d.text}</bdi>{d.unit}</span>;
                    })()}
                  </motion.div>
                ))}
              </div>
              {data.bestHour && (
                <div className="ca-insight">
                  <span className="material-symbols-outlined" aria-hidden="true">schedule</span>
                  <div>
                    <b>أفضل وقت للاتصال: الساعة {data.bestHour.hour}:00</b>
                    <small>نسبة الرد على الصادرة {data.bestHour.answerRate}% من {num(data.bestHour.outgoing)} مكالمة. تُقارن فقط الساعات التي فيها {data.bestHour.minCalls} مكالمة صادرة أو أكثر.</small>
                  </div>
                </div>
              )}
              <div className="ca-row-btns">
              <button type="button" className="ca-defs-btn" onClick={() => setShowDefs((v) => !v)}>{showDefs ? 'إخفاء طريقة الحساب' : 'كيف تُحسب هذه الأرقام؟'}</button>
              <label className="ca-compare"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> مقارنة بالفترة السابقة{data.previous ? ` (${dm(data.previous.from)} – ${dm(data.previous.to)})` : ''}</label>
              </div>
              <AnimatePresence>
                {showDefs && (
                  <motion.dl className="ca-defs" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                    {Object.entries(data.definitions).map(([key, v]) => <div key={key}><dt>{key === 'bookings' ? t.bookings : DEF_LABEL[key] ?? key}</dt><dd>{v}</dd></div>)}
                  </motion.dl>
                )}
              </AnimatePresence>

              {k && k.total === 0 ? (
                <div className="empty"><strong>لا توجد مكالمات في هذه الفترة</strong>تظهر المكالمات بعد أن يزامن تطبيق الـ Call Center سجل المكالمات.</div>
              ) : (
                <>
                  <div className="ca-grid">
                    <section className="card ca-card">
                      <h3>المكالمات يوميًا</h3>
                      <Bars label="المكالمات يوميًا" values={data.byDay.map((d) => d.total)} labels={data.byDay.map((d) => dm(d.day))} tip={(i) => { const d = data.byDay[i]; return `${dm(d.day)}: ${num(d.total)} مكالمة · ${num(d.answered)} مُجابة · ${num(d.missed)} فائتة`; }} />
                    </section>
                    <section className="card ca-card">
                      <h3>المكالمات حسب الساعة</h3>
                      <Bars label="المكالمات حسب الساعة" values={data.byHour} labels={data.byHour.map((_, h) => String(h))} tip={(h) => `الساعة ${h}:00 — ${num(data.byHour[h])} مكالمة${data.hourly?.[h]?.outgoing ? ` · نسبة الرد ${data.hourly[h].answerRate}%` : ''}`} />
                    </section>
                  </div>
                  <section className="card ca-card">
                    <h3>خريطة النشاط</h3>
                    <Heatmap grid={data.heatmap} />
                  </section>
                </>
              )}

              <section className="card ca-card">
                <div className="ca-card-head">
                  <h3>أداء الـ Call Center</h3>
                  <label className="ca-f inline"><span>الترتيب حسب</span>
                    <Select value={rank} onChange={(e) => setRank(e.target.value as keyof SetterRow)}>{RANKS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</Select>
                  </label>
                </div>
                <p className="hint" style={{ margin: '0 0 10px' }}>لا يدل عدد المكالمات أو طولها وحده على جودة العمل؛ قارن نسبة الرد والتحويل إلى {withAl(t.booking)} معًا.</p>
                {ranked.length === 0 ? <p className="hint">لا توجد بيانات.</p> : (
                  <div className="table-wrap">
                    <table className="ca-perf">
                      <thead><tr><th className="ca-rank">#</th><th className="ca-name">الـ Call Center</th>{PERF_COLS.map((c) => <th key={c.key} className={`ca-num${c.wide ? ' wide' : ''}${c.sort === rank ? ' ca-sorted' : ''}`} aria-sort={c.sort === rank ? 'descending' : undefined}>{c.key === 'bookings' ? t.bookings : c.label}</th>)}</tr></thead>
                      <tbody>
                        {ranked.map((s, i) => (
                          <tr key={s.userId}>
                            <td className="ca-rank">{i + 1}</td>
                            <td className="ca-name"><b>{s.name}</b></td>
                            {PERF_COLS.map((c) => <td key={c.key} className={`ca-num${c.sort === rank ? ' ca-sorted' : ''}`}>{c.sort === rank ? <b>{c.cell(s)}</b> : c.cell(s)}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}

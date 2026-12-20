'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { downloadFile } from '../../lib/download';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { DateField, useDateFloor } from '../ui/DatePicker';
import { floorOf, useDateFloors } from '../../lib/dateFloors';
import { withAl } from '../../lib/terms';
import { useTerms } from '../shell/TermsProvider';
import { STATUS_COLOR, statusLabel } from '../../lib/leads';
import { ModalShell } from '../ui/ModalShell';

interface CallRow {
  id: number;
  occurredAt: number;
  kind: string;
  kindLabel: string;
  durationSeconds: number;
  phoneNumber: string;
  cachedName: string | null;
  repName: string;
  leadId: number | null;
  leadName: string | null;
  leadStatus: string | null;
  doctorName: string | null;
  recordingId: number | null;
  note: string | null;
}
interface CallLog {
  total: number;
  page: number;
  pageSize: number;
  totals: { calls: number; answered: number; inbound: number; missed: number; rings: number; talkSeconds: number; unmatched: number; unmatchedSeconds?: number };
  byRep: RepStats[];
  rows: CallRow[];
}

interface RepStats {
  repId: string; repName: string;
  calls: number; outbound: number; answered: number; rings: number; inbound: number; missed: number; answerRate: number;
  talkSeconds: number; connected: number; avgSeconds: number; longestSeconds: number; distinctNumbers: number;
  firstCallAt: number | null; lastCallAt: number | null; lastUploadAt: number | null;
}
type SortKey = Exclude<keyof RepStats, 'repId' | 'repName' | 'connected'>;

const PAGE_SIZE = 100;
/** The popup lists this many unmatched calls at most; the total still shows. */
const UNMATCHED_LIST = 300;
/** Exact talk time from whole seconds: «23 د 13 ث», «46 ث», «1 س 2 د 5 ث»; nothing talked shows «—». */
const dur = (total: number) => {
  const sec = Math.max(0, Math.floor(total || 0));
  if (!sec) return '—';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  const parts = [];
  if (h) parts.push(`${h} س`);
  if (m) parts.push(`${m} د`);
  if (x || !parts.length) parts.push(`${x} ث`);
  return parts.join(' ');
};
const CAIRO = 'Africa/Cairo';
const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: CAIRO }).format(new Date(ms));
const hm = (ms: number) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: CAIRO }).format(new Date(ms));
const pct = (v: number) => `${Math.round(v)}%`;
/** Each kind as a badge: its label in standard Arabic, its direction glyph and its tone (calls.css). */
const KIND_BADGE: Record<string, { label: string; icon: string; tone: string }> = {
  answered: { label: 'صادرة مُجابة', icon: '↗', tone: 'good' },
  ring: { label: 'صادرة دون رد', icon: '↗', tone: 'warn' },
  inbound: { label: 'واردة', icon: '↙', tone: 'in' },
  missed: { label: 'فائتة', icon: '↙', tone: 'bad' },
};
const Empty = () => <span className="calls-empty">—</span>;
const MEDALS = ['🥇', '🥈', '🥉'];
/** The per-Setter columns in the old system's order; each one can rank the table. */
const COLS: { key: SortKey; label: string; show: (r: RepStats) => string; strong?: boolean }[] = [
  { key: 'calls', label: 'كل المكالمات', show: (r) => String(r.calls), strong: true },
  { key: 'talkSeconds', label: 'وقت الكلام', show: (r) => dur(r.talkSeconds) },
  { key: 'outbound', label: 'صادرة', show: (r) => String(r.outbound) },
  { key: 'answered', label: 'صادرة مُجابة', show: (r) => String(r.answered) },
  { key: 'answerRate', label: 'نسبة الرد', show: (r) => pct(r.answerRate) },
  { key: 'rings', label: 'صادرة دون رد', show: (r) => String(r.rings) },
  { key: 'inbound', label: 'واردة', show: (r) => String(r.inbound) },
  { key: 'missed', label: 'فائتة', show: (r) => String(r.missed) },
  { key: 'avgSeconds', label: 'متوسط المكالمة', show: (r) => dur(r.avgSeconds) },
  { key: 'longestSeconds', label: 'أطول مكالمة', show: (r) => dur(r.longestSeconds) },
  { key: 'distinctNumbers', label: 'أرقام مختلفة', show: (r) => String(r.distinctNumbers) },
  { key: 'firstCallAt', label: 'أول مكالمة', show: (r) => (r.firstCallAt ? hm(r.firstCallAt) : '—') },
  { key: 'lastCallAt', label: 'آخر مكالمة', show: (r) => (r.lastCallAt ? hm(r.lastCallAt) : '—') },
  { key: 'lastUploadAt', label: 'آخر رفع من الهاتف', show: (r) => (r.lastUploadAt ? `${day(r.lastUploadAt)} ${hm(r.lastUploadAt)}` : '—') },
];
const KINDS = [['', 'كل الأنواع'], ['answered', 'صادرة مُجابة'], ['ring', 'صادرة دون رد'], ['inbound', 'واردة'], ['missed', 'فائتة']];

/** سجل المكالمات on GET /api/call-log: the team's synced phone log, its filters, notes and recordings, with a ranked per-Setter stats table (all durations exact to the second). */
/** The popup behind the «غير مرتبطة بعميل» tile: who rang which number, when, and for how long, with the same date and rep filters. */
function UnmatchedCallsModal({ query, onClose }: { query: string; onClose: () => void }) {
  const [rows, setRows] = useState<CallRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams(query);
    p.set('match', 'unmatched');
    p.set('page', '1');
    p.set('pageSize', String(UNMATCHED_LIST));
    apiRequest<CallLog>(`/call-log?${p}`)
      .then((d) => { if (alive) { setRows(d.rows); setTotal(d.total); } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'حدث خطأ'); });
    return () => { alive = false; };
  }, [query]);

  const seconds = (rows ?? []).reduce((sum, r) => sum + (r.durationSeconds || 0), 0);
  return (
    <ModalShell title="مكالمات غير مرتبطة بعميل" onClose={onClose} xwide>
      {error && <p className="hint" role="alert">{error}</p>}
      {!rows && !error && <p className="hint">جارٍ التحميل…</p>}
      {rows && (
        <>
          <p className="hint">
            {total} مكالمة · مدتها {dur(seconds)} · لا تُحتسب ضمن دقايق الشغل ولا الإحصائيات
            {total > rows.length ? ` · بتعرض أول ${rows.length}` : ''}
          </p>
          {rows.length === 0 ? (
            <p className="calls-none">لا توجد مكالمات غير مرتبطة في هذه الفترة.</p>
          ) : (
            <div className="table-wrap calls-unmatched-table">
              <table className="calls-log">
                <thead>
                  <tr><th>الوقت</th><th>الموظف</th><th>النوع</th><th>المدة</th><th>الرقم</th><th>الاسم من الهاتف</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap"><b className="calls-time">{hm(r.occurredAt)}</b><div className="calls-sub" dir="ltr">{day(r.occurredAt)}</div></td>
                      <td className="calls-rep">{r.repName}</td>
                      <td className="nowrap">{r.kindLabel}</td>
                      <td className="nowrap calls-dur">{r.durationSeconds > 0 ? dur(r.durationSeconds) : <Empty />}</td>
                      <td dir="ltr" className="nowrap">{r.phoneNumber}</td>
                      <td>{r.cachedName || <Empty />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </ModalShell>
  );
}

export function CallsView() {
  const terms = useTerms();
  const today = cairoToday();
  const [sortKey, setSortKey] = useState<SortKey>('calls');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [type, setType] = useState('');
  const [repId, setRepId] = useState('');
  // a chosen employee's dates start on the day they joined
  const floors = useDateFloors();
  const since = floorOf(floors, { user: repId });
  useDateFloor(since, from, setFrom);
  useDateFloor(since, to, setTo);
  const [match, setMatch] = useState('');
  const [recording, setRecording] = useState('');
  const [notes, setNotes] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reps, setReps] = useState<{ id: string; name: string }[]>([]);
  const [data, setData] = useState<CallLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [unmatchedOpen, setUnmatchedOpen] = useState(false);

  const params = useCallback(() => {
    const p = new URLSearchParams({ from, to });
    if (type) p.set('type', type);
    if (repId) p.set('repId', repId);
    if (match) p.set('match', match);
    if (recording) p.set('recording', recording);
    if (notes) p.set('notes', notes);
    if (search) p.set('q', search);
    return p;
  }, [from, to, type, repId, match, recording, notes, search]);

  // a changed filter starts again from the first page
  useEffect(() => { setPage(1); }, [params]);
  // the text search waits for the typing to stop
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const p = params();
      p.set('page', String(page));
      p.set('pageSize', String(PAGE_SIZE));
      const d = await apiRequest<CallLog>(`/call-log?${p}`);
      setData(d);
      setReps((old) => {
        const m = new Map(old.map((r) => [r.id, r.name]));
        d.byRep.forEach((r) => m.set(r.repId, r.repName));
        return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      });
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, [params, page]);
  useEffect(() => { load(); }, [load]);

  async function exportXlsx() {
    setExporting(true);
    try { await downloadFile(`/call-log/export?${params()}`, `calls-${from}-${to}.xlsx`); } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر التصدير'); } finally { setExporting(false); }
  }

  const t = data?.totals;
  const ranked = data ? [...data.byRep].sort((a, b) => {
    const d = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
    return (sortDir === 'desc' ? -d : d) || b.calls - a.calls || a.repName.localeCompare(b.repName, 'ar');
  }) : [];
  // the # follows the rows as shown: equal values on the chosen column share a place (1, 2, 2, 4), and the medals go to the first three places
  const places: number[] = [];
  ranked.forEach((r, i) => { places.push(i > 0 && (Number(r[sortKey]) || 0) === (Number(ranked[i - 1][sortKey]) || 0) ? places[i - 1] : i + 1); });
  const sortBy = (k: SortKey) => { if (k === sortKey) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); else { setSortKey(k); setSortDir('desc'); } };
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = !!(type || repId || match || recording || notes || search);
  // the recording / note column shows only when this page has one, or a filter asks for them
  const extras = !!data && (!!recording || !!notes || data.rows.some((r) => r.recordingId || r.note));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card calls-filters">
        <div className="calls-f"><span>من</span><DateField value={from} min={since} max={to} onChange={setFrom} aria-label="من" /></div>
        <div className="calls-f"><span>إلى</span><DateField value={to} min={from} max={today} onChange={setTo} aria-label="إلى" /></div>
        <label className="calls-f"><span>النوع</span><Select value={type} onChange={(e) => setType(e.target.value)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></label>
        <label className="calls-f"><span>Call Center</span><Select value={repId} onChange={(e) => setRepId(e.target.value)}><option value="">الكل</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
        <label className="calls-f"><span>الربط</span><Select value={match} onChange={(e) => setMatch(e.target.value)}><option value="">الكل</option><option value="matched">مرتبطة بعميل</option><option value="unmatched">غير مرتبطة (لا تُحتسب)</option></Select></label>
        <label className="calls-f"><span>التسجيل</span><Select value={recording} onChange={(e) => setRecording(e.target.value)}><option value="">الكل</option><option value="with">بتسجيل</option><option value="without">مُجابة بلا تسجيل</option></Select></label>
        <label className="calls-f"><span>الملاحظات</span><Select value={notes} onChange={(e) => setNotes(e.target.value)}><option value="">الكل</option><option value="with">بملاحظة</option></Select></label>
        <label className="calls-f wide"><span>بحث</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم، اسم أو كلمة في الملاحظة" /></label>
        <button type="button" className="calls-export" onClick={exportXlsx} disabled={exporting || !data?.total}>{exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}</button>
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {unmatchedOpen && <UnmatchedCallsModal query={params().toString()} onClose={() => setUnmatchedOpen(false)} />}
      {t && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">المكالمات</div><div className="value">{t.calls}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">صادرة مُجابة</div><div className="value">{t.answered}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">صادرة دون رد</div><div className="value">{t.rings}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--teal)' }} /><div className="label">واردة</div><div className="value">{t.inbound}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">فائتة</div><div className="value">{t.missed}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--violet)' }} /><div className="label">مدة المكالمات</div><div className="value">{dur(t.talkSeconds)}</div></div>
          <button type="button" className="tile clickable calls-tile-open" onClick={() => setUnmatchedOpen(true)} aria-haspopup="dialog">
            <span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">غير مرتبطة بعميل</div><div className="value">{t.unmatched}</div>
            <div className="calls-sub">{t.unmatchedSeconds ? `${dur(t.unmatchedSeconds)} · ` : ''}لا تُحتسب ضمن العمل · اضغط للتفاصيل</div>
          </button>
        </div>
      )}
      {data && data.byRep.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div className="calls-rank">
            <span>رتّب الموظفين حسب</span>
            <Select value={sortKey} onChange={(e) => { setSortKey(e.target.value as SortKey); }} aria-label="رتّب الموظفين حسب">{COLS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
            <Select value={sortDir} onChange={(e) => setSortDir(e.target.value as 'desc' | 'asc')} aria-label="اتجاه الترتيب"><option value="desc">الأعلى أولًا ↓</option><option value="asc">الأقل أولًا ↑</option></Select>
          </div>
          <div className="table-wrap calls-reps">
            <table>
              <thead><tr>
                <th>#</th><th>الموظف</th>
                {COLS.map((c) => (
                  <th key={c.key} className={`nowrap calls-sort${c.key === sortKey ? ' on' : ''}`} onClick={() => sortBy(c.key)} aria-sort={c.key === sortKey ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'}>
                    {c.label}{c.key === sortKey ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                  </th>
                ))}
              </tr></thead>
              <tbody>{ranked.map((r, i) => (
                <tr key={r.repId}>
                  <td className="nowrap calls-place">{places[i] <= 3 ? <span className="calls-medal" title={`المركز ${places[i]}`}>{MEDALS[places[i] - 1]}</span> : places[i]}</td>
                  <td className="nowrap">{r.repName}</td>
                  {COLS.map((c) => <td key={c.key} className="nowrap">{c.strong ? <b>{c.show(r)}</b> : c.show(r)}</td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
      {data && (
        <div className="table-wrap calls-log" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
          <table>
            <thead><tr>
              <th className="nowrap">الوقت</th><th>الموظف</th><th className="nowrap">النوع</th><th className="nowrap">المدة</th>
              <th>العميل</th><th>{withAl(terms.unit)}</th>{extras && <th>التسجيل والملاحظة</th>}
            </tr></thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={extras ? 7 : 6} className="calls-none">{filtered ? 'لا توجد مكالمات تطابق هذه الفلاتر.' : 'لا توجد مكالمات في هذه الفترة.'}</td></tr>}
              {data.rows.map((r) => {
                const k = KIND_BADGE[r.kind];
                const sc = r.leadStatus ? STATUS_COLOR[r.leadStatus] ?? 'var(--text-muted)' : '';
                return (
                  <tr key={r.id}>
                    <td className="nowrap"><b className="calls-time">{hm(r.occurredAt)}</b><div className="calls-sub" dir="ltr">{day(r.occurredAt)}</div></td>
                    <td className="calls-rep">{r.repName}</td>
                    <td className="nowrap">
                      {k ? <span className={`calls-kind ${k.tone}`}><i aria-hidden="true">{k.icon}</i>{k.label}</span> : <span className="calls-kind">{r.kindLabel}</span>}
                    </td>
                    <td className="nowrap calls-dur">{r.durationSeconds > 0 ? dur(r.durationSeconds) : <Empty />}</td>
                    <td className="calls-lead">
                      <div className="calls-lead-top">
                        {r.leadId ? <Link href={`/leads/${r.leadId}`}>{r.leadName}</Link> : <span className="calls-unmatched">{r.cachedName || 'غير مرتبطة بعميل'}</span>}
                        {r.leadId && r.leadStatus && (
                          <span className="calls-status" style={{ color: sc, background: `color-mix(in srgb, ${sc} 12%, transparent)` }}>{statusLabel(r.leadStatus, terms)}</span>
                        )}
                      </div>
                      <div className="calls-phone" dir="ltr">{r.phoneNumber}</div>
                    </td>
                    <td>{r.doctorName || <Empty />}</td>
                    {extras && (
                      <td className="calls-extra">
                        {r.recordingId ? (r.leadId ? <Link href={`/leads/${r.leadId}`} className="calls-rec">● مسجّلة</Link> : <span className="calls-rec">● مسجّلة</span>) : null}
                        {r.note ? <div className="calls-note">{r.note}</div> : null}
                        {!r.recordingId && !r.note && <Empty />}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.total > 0 && (
            <div className="pager">
              <span>صفحة {page} من {pages} · {data.total} سطر في السجل</span>
              <span className="spacer" />
              <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>→ السابق</button>
              <button type="button" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>التالي ←</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

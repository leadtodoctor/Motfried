'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { downloadFile } from '../../lib/download';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';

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
  doctorName: string | null;
  recordingId: number | null;
  note: string | null;
}
interface CallLog {
  total: number;
  page: number;
  pageSize: number;
  totals: { calls: number; answered: number; inbound: number; missed: number; rings: number; talkSeconds: number; unmatched: number };
  byRep: { repId: string; repName: string; calls: number; answered: number; talkSeconds: number }[];
  rows: CallRow[];
}

const PAGE_SIZE = 100;
const mins = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} س ${Math.round((s % 3600) / 60)} د` : `${Math.round(s / 60)} د`);
const clock = (ms: number) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(new Date(ms));
const KINDS = [['', 'كل الأنواع'], ['answered', 'صادرة مُجابة'], ['ring', 'صادرة دون رد'], ['inbound', 'واردة'], ['missed', 'فائتة']];

/** سجل المكالمات on GET /api/call-log: the team's synced phone log, its filters, notes and recordings, with per-Setter totals. */
export function CallsView() {
  const today = cairoToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [type, setType] = useState('');
  const [repId, setRepId] = useState('');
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
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = !!(type || repId || match || recording || notes || search);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card calls-filters">
        <div className="calls-f"><span>من</span><DateField value={from} max={to} onChange={setFrom} aria-label="من" /></div>
        <div className="calls-f"><span>إلى</span><DateField value={to} min={from} max={today} onChange={setTo} aria-label="إلى" /></div>
        <label className="calls-f"><span>النوع</span><Select value={type} onChange={(e) => setType(e.target.value)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></label>
        <label className="calls-f"><span>Call Center</span><Select value={repId} onChange={(e) => setRepId(e.target.value)}><option value="">الكل</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
        <label className="calls-f"><span>الربط</span><Select value={match} onChange={(e) => setMatch(e.target.value)}><option value="">الكل</option><option value="matched">مرتبطة بعميل</option><option value="unmatched">غير مرتبطة</option></Select></label>
        <label className="calls-f"><span>التسجيل</span><Select value={recording} onChange={(e) => setRecording(e.target.value)}><option value="">الكل</option><option value="with">بتسجيل</option><option value="without">مُجابة بلا تسجيل</option></Select></label>
        <label className="calls-f"><span>الملاحظات</span><Select value={notes} onChange={(e) => setNotes(e.target.value)}><option value="">الكل</option><option value="with">بملاحظة</option></Select></label>
        <label className="calls-f wide"><span>بحث</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="رقم، اسم أو كلمة في الملاحظة" /></label>
        <button type="button" className="calls-export" onClick={exportXlsx} disabled={exporting || !data?.total}>{exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}</button>
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {t && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">المكالمات</div><div className="value">{t.calls}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">صادرة مُجابة</div><div className="value">{t.answered}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">صادرة دون رد</div><div className="value">{t.rings}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--teal)' }} /><div className="label">واردة</div><div className="value">{t.inbound}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">فائتة</div><div className="value">{t.missed}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--violet)' }} /><div className="label">مدة المكالمات</div><div className="value">{mins(t.talkSeconds)}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">غير مرتبطة بعميل</div><div className="value">{t.unmatched}</div></div>
        </div>
      )}
      {data && data.byRep.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>المكالمات</th><th>صادرة مُجابة</th><th>مدة المكالمات</th></tr></thead>
            <tbody>{data.byRep.map((r) => (
              <tr key={r.repId}><td>{r.repName}</td><td>{r.calls}</td><td>{r.answered}</td><td>{mins(r.talkSeconds)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {data && (
        <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
          <table>
            <thead><tr><th>الوقت</th><th>الموظف</th><th>الرقم</th><th>العميل</th><th>النوع</th><th>المدة</th><th>تسجيل</th><th>ملاحظة الموظف</th></tr></thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={8} className="hint">{filtered ? 'لا توجد مكالمات تطابق هذه الفلاتر.' : 'لا توجد مكالمات في هذه الفترة.'}</td></tr>}
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{clock(r.occurredAt)}</td>
                  <td>{r.repName}</td>
                  <td dir="ltr" className="nowrap">{r.phoneNumber}</td>
                  <td>{r.leadId ? <Link href={`/leads/${r.leadId}`}>{r.leadName}</Link> : <span className="hint">{r.cachedName || 'غير مرتبطة بعميل'}</span>}</td>
                  <td>{r.kindLabel}</td>
                  <td className="nowrap">{r.durationSeconds ? mins(r.durationSeconds) : '—'}</td>
                  <td>{r.recordingId ? (r.leadId ? <Link href={`/leads/${r.leadId}`} className="calls-rec">مسجّلة</Link> : <span className="calls-rec">مسجّلة</span>) : <span className="hint">—</span>}</td>
                  <td className="calls-note">{r.note || <span className="hint">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.total > PAGE_SIZE && (
            <div className="pager">
              <span>{(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + data.rows.length} من {data.total}</span>
              <span className="spacer" />
              <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>→ السابق</button>
              <span>صفحة {page} من {pages}</span>
              <button type="button" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>التالي ←</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

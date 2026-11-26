'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';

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
}
interface CallLog {
  total: number;
  totals: { calls: number; answered: number; inbound: number; missed: number; rings: number; talkSeconds: number; unmatched: number };
  byRep: { repId: string; repName: string; calls: number; answered: number; talkSeconds: number }[];
  rows: CallRow[];
}

const mins = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}س ${Math.round((s % 3600) / 60)}د` : `${Math.round(s / 60)}د`);
const clock = (ms: number) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(new Date(ms));
const KINDS = [['', 'كل المكالمات'], ['answered', 'رد'], ['ring', 'رنين - لم يرد'], ['inbound', 'واردة'], ['missed', 'فايتة']];

/** سجل المكالمات on GET /api/call-log: the team's synced phone log with per-rep totals. */
export function CallsView() {
  const today = cairoToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [type, setType] = useState('');
  const [data, setData] = useState<CallLog | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const p = new URLSearchParams({ from, to });
      if (type) p.set('type', type);
      setData(await apiRequest<CallLog>(`/call-log?${p}`));
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    }
  }, [from, to, type]);
  useEffect(() => { load(); }, [load]);

  const t = data?.totals;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="hint">من <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="hint">إلى <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="نوع المكالمة">
          {KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {t && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">المكالمات</div><div className="value">{t.calls}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">تم الرد عليها</div><div className="value">{t.answered}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">مكالمات غير مُجابة</div><div className="value">{t.rings}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--teal)' }} /><div className="label">واردة</div><div className="value">{t.inbound}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">فايتة</div><div className="value">{t.missed}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--violet)' }} /><div className="label">مدة المكالمات</div><div className="value">{mins(t.talkSeconds)}</div></div>
        </div>
      )}
      {data && data.byRep.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>المكالمات</th><th>تم الرد</th><th>مدة المكالمات</th></tr></thead>
            <tbody>{data.byRep.map((r) => (
              <tr key={r.repId}><td>{r.repName}</td><td>{r.calls}</td><td>{r.answered}</td><td>{mins(r.talkSeconds)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الوقت</th><th>الموظف</th><th>الرقم</th><th>العميل</th><th>النوع</th><th>المدة</th></tr></thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={6} className="hint">لا يوجد مكالمات في هذه المدة.</td></tr>}
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{clock(r.occurredAt)}</td>
                  <td>{r.repName}</td>
                  <td dir="ltr" className="nowrap">{r.phoneNumber}</td>
                  <td>{r.leadId ? <Link href={`/leads/${r.leadId}`}>{r.leadName}</Link> : <span className="hint">{r.cachedName || 'غير مرتبط بعميل'}</span>}</td>
                  <td>{r.kindLabel}</td>
                  <td className="nowrap">{r.durationSeconds ? mins(r.durationSeconds) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

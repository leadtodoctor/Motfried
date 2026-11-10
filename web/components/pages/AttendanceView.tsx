'use client';

import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';

interface Rep {
  id: string;
  name: string;
  events: number;
  firstAt: string | null;
  lastAt: string | null;
  present: boolean;
  activeWorkSeconds: number | null;
  record: { kind: string; fromTime: string | null; toTime: string | null; approved: boolean; note: string | null } | null;
}
interface Day { date: string; weeklyOff: boolean; reps: Rep[] }

const KIND: Record<string, string> = { absent: 'غياب', leave: 'إجازة', permission: 'إذن', late: 'تأخير' };
const hm = (s: string | null) => (s ? s.slice(11, 16) : '—');
const hrs = (s: number | null) => (s == null ? '—' : `${Math.floor(s / 3600)}س ${Math.round((s % 3600) / 60)}د`);

/** الحضور والغياب on GET /api/performance/attendance (a day) and POST/DELETE for the manager's record. */
export function AttendanceView({ canEdit }: { canEdit: boolean }) {
  const [date, setDate] = useState(cairoToday());
  const [data, setData] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await apiRequest<Day>(`/performance/attendance?date=${date}`)); }
    catch (e) { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); }
  }, [date]);
  useEffect(() => { load(); }, [load]);

  async function record(userId: string, kind: string) {
    try {
      if (kind === '') await apiRequest(`/performance/attendance?userId=${userId}&date=${date}`, { method: 'DELETE' });
      else await apiRequest('/performance/attendance', { method: 'POST', body: { userId, date, kind } });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'حدث خطأ'); }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
        <label className="hint">اليوم <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {data?.weeklyOff && <span className="badge">إجازة أسبوعية</span>}
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>الحالة</th><th>أول نشاط</th><th>آخر نشاط</th><th>وقت العمل</th><th>تسجيل</th></tr></thead>
            <tbody>
              {data.reps.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.record ? <span style={{ color: 'var(--warning)' }}>{KIND[r.record.kind] ?? r.record.kind}</span> : r.present ? <span style={{ color: 'var(--good)' }}>حاضر</span> : <span style={{ color: 'var(--critical)' }}>لا يوجد نشاط</span>}</td>
                  <td className="nowrap" dir="ltr">{hm(r.firstAt)}</td>
                  <td className="nowrap" dir="ltr">{hm(r.lastAt)}</td>
                  <td className="nowrap">{hrs(r.activeWorkSeconds)}</td>
                  <td>
                    {canEdit ? (
                      <select value={r.record?.kind ?? ''} onChange={(e) => record(r.id, e.target.value)} aria-label={`تسجيل ${r.name}`}>
                        <option value="">—</option>
                        <option value="absent">غياب</option>
                        <option value="leave">إجازة</option>
                      </select>
                    ) : '—'}
                  </td>
                </tr>
              ))}
              {data.reps.length === 0 && <tr><td colSpan={6} className="hint">لا يوجد موظفين.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

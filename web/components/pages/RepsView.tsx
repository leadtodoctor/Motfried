'use client';

import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';
import { DateField } from '../ui/DatePicker';

interface Badge { status: string; reason: string | null; callsTarget: number | null; minutesTarget: number | null; calls: number; minutes: number }
interface RepBadge { id: string; name: string; teamId: number | null; badge: Badge }

const STATUS: Record<string, [string, string]> = {
  good: ['حقق الهدف', 'var(--good)'],
  bad: ['مقصّر', 'var(--critical)'],
  pending: ['لم يحن موعده بعد', 'var(--warning)'],
  exempt: ['معفى', 'var(--text-muted)'],
};
const pct = (v: number, t: number | null) => (t ? Math.min(100, Math.round((v / t) * 100)) : null);

function Meter({ value, target, label }: { value: number; target: number | null; label: string }) {
  const p = pct(value, target);
  return (
    <div style={{ minWidth: 130 }}>
      <div className="hint" style={{ fontSize: 12 }}>{label}: {value}{target ? ` / ${target}` : ''}</div>
      {p !== null && (
        <div style={{ height: 5, borderRadius: 3, background: 'var(--surface-3)', marginTop: 4 }}>
          <div style={{ width: `${p}%`, height: '100%', borderRadius: 3, background: p >= 100 ? 'var(--good)' : 'var(--brand)' }} />
        </div>
      )}
    </div>
  );
}

/** Setter والأداء on GET /api/performance/badges: each rep's day against the target, with the reason for the badge. */
export function RepsView() {
  const [date, setDate] = useState(cairoToday());
  const [reps, setReps] = useState<RepBadge[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setReps((await apiRequest<{ date: string; reps: RepBadge[] }>(`/performance/badges?date=${date}`)).reps); }
    catch (e) { setReps(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); }
  }, [date]);
  useEffect(() => { load(); }, [load]);

  const count = (s: string) => (reps ?? []).filter((r) => r.badge.status === s).length;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 12 }}>
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>اليوم <DateField value={date} onChange={setDate} aria-label="اليوم" /></span>
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      {reps && (
        <div className="tiles">
          {(['good', 'bad', 'pending', 'exempt'] as const).map((s) => (
            <div className="tile" key={s}><span className="bar" style={{ background: STATUS[s][1] }} /><div className="label">{STATUS[s][0]}</div><div className="value">{count(s)}</div></div>
          ))}
        </div>
      )}
      {reps && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>الحالة</th><th>المكالمات</th><th>الدقائق</th><th>السبب</th></tr></thead>
            <tbody>
              {reps.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد موظفين.</td></tr>}
              {reps.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td><span style={{ color: (STATUS[r.badge.status] ?? STATUS.exempt)[1], fontWeight: 600 }}>{(STATUS[r.badge.status] ?? STATUS.exempt)[0]}</span></td>
                  <td><Meter value={r.badge.calls} target={r.badge.callsTarget} label="مكالمات" /></td>
                  <td><Meter value={r.badge.minutes} target={r.badge.minutesTarget} label="دقائق" /></td>
                  <td className="hint">{r.badge.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

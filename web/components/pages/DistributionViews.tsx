'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { formatDate } from '../../lib/billing';

interface WorkRep { id: string; name: string; active: boolean; primaryDoctorName: string | null; activeCount: number; todayCount: number; totalCount: number }
interface PoolDoctor { id: number; name: string; unowned: number; oldestCreatedAt: string | null; linkedReps: { id: string; name: string; rank: string }[] }

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    apiRequest<T>(path).then((d) => alive && setData(d)).catch((e) => alive && setError(e instanceof Error ? e.message : 'حدث خطأ'));
    return () => { alive = false; };
  }, [path]);
  return { data, error };
}

/** حمل العمل: each sales rep's open leads, today's claims and total, from GET /api/distribution/workload. */
export function WorkloadView() {
  const { data, error } = useLoad<{ reps: WorkRep[] }>('/distribution/workload');
  const max = Math.max(1, ...(data?.reps ?? []).map((r) => r.activeCount));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>الدكتور الأساسي</th><th>شغال الآن</th><th>سُحب اليوم</th><th>الإجمالي</th></tr></thead>
            <tbody>
              {data.reps.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد callcenter.</td></tr>}
              {data.reps.map((r) => (
                <tr key={r.id} style={r.active ? undefined : { opacity: 0.55 }}>
                  <td>{r.name}{!r.active && <span className="hint"> (موقوف)</span>}</td>
                  <td className="hint">{r.primaryDoctorName ?? '—'}</td>
                  <td style={{ minWidth: 160 }}>
                    <b>{r.activeCount}</b>
                    <div style={{ height: 5, borderRadius: 3, background: 'var(--surface-3)', marginTop: 4 }}>
                      <div style={{ width: `${(r.activeCount / max) * 100}%`, height: '100%', borderRadius: 3, background: 'var(--brand)' }} />
                    </div>
                  </td>
                  <td>{r.todayCount}</td>
                  <td>{r.totalCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** التوزيع والربط: what waits unowned in each doctor's pool and which reps can draw from it, from GET /api/distribution/pool. */
export function PoolView() {
  const { data, error } = useLoad<{ doctors: PoolDoctor[] }>('/distribution/pool');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الدكتور</th><th>مستني توزيع</th><th>أقدم واحد</th><th>الموظفين المربوطين</th></tr></thead>
            <tbody>
              {data.doctors.length === 0 && <tr><td colSpan={4} className="hint">لا يوجد أطباء.</td></tr>}
              {data.doctors.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td><b style={{ color: d.unowned && d.linkedReps.length === 0 ? 'var(--critical)' : undefined }}>{d.unowned}</b></td>
                  <td className="hint">{d.unowned ? formatDate(d.oldestCreatedAt) : '—'}</td>
                  <td>{d.linkedReps.length ? d.linkedReps.map((r) => r.name).join('، ') : <span style={{ color: d.unowned ? 'var(--critical)' : 'var(--text-muted)' }}>لا أحد مرتبط</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

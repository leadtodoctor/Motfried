'use client';

import { useTerms } from '../shell/TermsProvider';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';

interface PlanCase {
  caseId: number; caseName: string | null; phone: string | null; leadId: number | null; state: string; due: boolean;
  visitDay: string | null; daysSinceVisit: number | null; nextOn: string | null; tries: number; maxTries: number; followups: number;
  ownerName?: string | null; doctorName?: string | null; clinicName?: string | null; closedReasonLabel: string | null;
}
interface Resp { cases: PlanCase[]; summary: { examined: number; started: number; startedAfterFollowup: number; pending: number; due: number; unowned: number; closed: number } }

const STATES: [string, string][] = [['pending', 'قيد المتابعة'], ['started', 'بدأ الخطة'], ['closed', 'أُغلق'], ['all', 'الكل']];

/** الخطة العلاجية: the chase after an examination until the plan starts or is closed, on GET /api/plan-followups. */
export function PlanFollowupView({ planWord }: { planWord: string }) {
  const t = useTerms();
  const [state, setState] = useState('pending');
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    apiRequest<Resp>(`/plan-followups?state=${state}`).then(setData).catch((e) => { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); });
  }, [state]);

  const s = data?.summary;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {s && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">{t.status_examined}</div><div className="value">{s.examined}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">بدأوا {planWord}</div><div className="value">{s.started}</div><div className="pct">{s.startedAfterFollowup} بعد متابعة</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">قيد المتابعة</div><div className="value">{s.pending}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">مستحق الآن</div><div className="value">{s.due}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">دون مسؤول</div><div className="value">{s.unowned}</div></div>
        </div>
      )}
      <div className="card" style={{ padding: 12, display: 'flex', gap: 8 }}>
        {STATES.map(([k, l]) => <button key={k} type="button" className={state === k ? 'primary' : ''} onClick={() => setState(k)}>{l}</button>)}
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الحالة</th><th>الجوال</th><th>الزيارة</th><th>المتابعة القادمة</th><th>المحاولات</th><th>المسؤول</th><th /></tr></thead>
            <tbody>
              {data.cases.length === 0 && <tr><td colSpan={7} className="hint">لا يوجد حالات هنا.</td></tr>}
              {data.cases.map((c) => (
                <tr key={c.caseId}>
                  <td>{c.leadId ? <Link href={`/leads/${c.leadId}`}>{c.caseName}</Link> : c.caseName}</td>
                  <td dir="ltr" className="nowrap">{c.phone ?? '—'}</td>
                  <td className="nowrap">{c.visitDay ?? '—'}{c.daysSinceVisit != null && <span className="hint"> (من {c.daysSinceVisit} يوم)</span>}</td>
                  <td className="nowrap" style={{ color: c.due ? 'var(--critical)' : undefined }}>{c.state === 'pending' ? c.nextOn ?? '—' : c.closedReasonLabel ?? '—'}</td>
                  <td>{c.tries}/{c.maxTries}</td>
                  <td>{c.ownerName ?? <span className="hint">—</span>}</td>
                  <td>{c.phone && <a className="btn" href={`tel:${c.phone}`}>اتصال</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

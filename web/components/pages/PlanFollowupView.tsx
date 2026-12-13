'use client';

import { useTerms } from '../shell/TermsProvider';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { PlanLeadSearch } from './PlanLeadStarter';

interface PlanCase {
  caseId: number; caseName: string | null; leadName?: string | null; phone: string | null; leadId: number | null; state: string; due: boolean;
  visitDay: string | null; daysSinceVisit: number | null; nextOn: string | null; tries: number; maxTries: number; followups: number;
  ownerName?: string | null; doctorName?: string | null; clinicName?: string | null; campaignName?: string | null; closedReasonLabel: string | null;
}
interface Resp { cases: PlanCase[]; summary: { examined: number; started: number; startedAfterFollowup: number; pending: number; due: number; unowned: number; closed: number } }
interface Opt { id: number; name: string; doctorId?: number | null }

const STATES: [string, string][] = [['pending', 'قيد المتابعة'], ['started', 'بدأ الخطة'], ['closed', 'أُغلق'], ['all', 'الكل']];

/** الخطة العلاجية: the chase after an examination until the plan starts or is closed, on GET /api/plan-followups. */
export function PlanFollowupView({ planWord }: { planWord: string }) {
  const t = useTerms();
  const [state, setState] = useState('pending');
  const [doctorId, setDoctorId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [doctors, setDoctors] = useState<Opt[]>([]);
  const [campaigns, setCampaigns] = useState<Opt[]>([]);
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<any[]>('/doctors').then((d) => setDoctors((d ?? []).map((x) => ({ id: Number(x.id), name: String(x.name) })))).catch(() => setDoctors([]));
    apiRequest<any[]>('/campaigns').then((c) => setCampaigns((c ?? []).map((x) => ({ id: Number(x.id), name: String(x.name), doctorId: x.doctor_id ?? x.doctorId ?? null })))).catch(() => setCampaigns([]));
  }, []);

  // the search waits for the typing to stop
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(h); }, [text]);

  useEffect(() => {
    setError(null);
    const p = new URLSearchParams({ state });
    if (doctorId) p.set('doctorId', doctorId);
    if (campaignId) p.set('campaignId', campaignId);
    if (q) p.set('q', q);
    apiRequest<Resp>(`/plan-followups?${p}`).then(setData).catch((e) => { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); });
  }, [state, doctorId, campaignId, q]);

  const campaignOpts = useMemo(() => (doctorId ? campaigns.filter((c) => String(c.doctorId) === doctorId) : campaigns), [campaigns, doctorId]);
  const filtered = !!(doctorId || campaignId || text.trim());
  const s = data?.summary;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PlanLeadSearch planWord={planWord} leadWord={t.lead} unitWord={t.unit} />
      {s && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">{t.status_examined}</div><div className="value">{s.examined}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">بدأوا {planWord}</div><div className="value">{s.started}</div><div className="pct">{s.startedAfterFollowup} بعد متابعة</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">قيد المتابعة</div><div className="value">{s.pending}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">مستحق الآن</div><div className="value">{s.due}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">دون مسؤول</div><div className="value">{s.unowned}</div></div>
        </div>
      )}
      <div className="card fin-filters" role="search" aria-label={`تصفية ${planWord}`}>
        <div className="plan-states" role="group" aria-label="الحالة">
          {STATES.map(([k, l]) => <button key={k} type="button" aria-pressed={state === k} className={state === k ? 'primary' : ''} onClick={() => setState(k)}>{l}</button>)}
        </div>
        <label><span>{t.unit}</span>
          <Select value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setCampaignId(''); }}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        <label><span>{t.campaign}</span>
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">كل {t.campaigns}</option>
            {campaignOpts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label className="fin-search"><span>بحث</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={`اسم ${t.lead} أو أي رقم له، أو اسم ${t.campaign} أو ${t.unit}`} />
        </label>
        {filtered && <button type="button" onClick={() => { setDoctorId(''); setCampaignId(''); setText(''); }}>مسح التصفية</button>}
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الحالة</th><th>الجوال</th><th>{t.unit}</th><th>{t.campaign}</th><th>الزيارة</th><th>المتابعة القادمة</th><th>المحاولات</th><th>المسؤول</th><th /></tr></thead>
            <tbody>
              {data.cases.length === 0 && <tr><td colSpan={9} className="hint">{filtered ? 'لا توجد حالات مطابقة للتصفية.' : 'لا يوجد حالات هنا.'}</td></tr>}
              {data.cases.map((c) => (
                <tr key={c.caseId}>
                  <td>
                    {c.leadId ? <Link href={`/leads/${c.leadId}`}>{c.caseName || c.leadName}</Link> : c.caseName}
                    {c.leadName && c.caseName && c.leadName !== c.caseName && <div className="hint">{t.lead}: {c.leadName}</div>}
                  </td>
                  <td dir="ltr" className="nowrap">{c.phone ?? '—'}</td>
                  <td>{c.clinicName ?? c.doctorName ?? '—'}</td>
                  <td>{c.campaignName ?? <span className="hint">—</span>}</td>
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

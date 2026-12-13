'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { askConfirm } from '../ui/ConfirmHost';

export interface PlanLead {
  leadId: number; name: string | null; phone: string | null; status: string; doctorName: string | null; campaignName: string | null;
  caseId: number | null; started: boolean; startedOn: string | null; reportedByName: string | null;
}

/** One lead's «بدأ الخطة» switch: POST /api/plan-leads/:id/started (a clinic's CRM Admin only; the server checks). */
export function PlanLeadButton({ lead, planWord, onChange }: { lead: PlanLead; planWord: string; onChange?: (l: PlanLead) => void }) {
  const [cur, setCur] = useState(lead);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setCur(lead), [lead]);

  async function flip(started: boolean) {
    if (!started && !(await askConfirm(`إرجاع «${cur.name ?? ''}» إلى «لم يبدأ ${planWord}»؟`))) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await apiRequest<{ allowed: boolean; lead: PlanLead }>(`/plan-leads/${cur.leadId}/started`, { method: 'POST', body: { started } });
      setCur(r.lead);
      onChange?.(r.lead);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
      {cur.started ? (
        <>
          <span className="badge" style={{ color: 'var(--good)' }}>
            بدأ {planWord}{cur.startedOn ? ` · ${cur.startedOn}` : ''}{cur.reportedByName ? ` · ${cur.reportedByName}` : ''}
          </span>
          <button type="button" disabled={busy} onClick={() => flip(false)} style={{ color: 'var(--critical)' }}>أرجعها إلى «لم يبدأ»</button>
        </>
      ) : (
        <button type="button" className="primary" disabled={busy} onClick={() => flip(true)}>بدأ {planWord} ✓</button>
      )}
      {err && <span className="hint" role="alert" style={{ color: 'var(--critical)' }}>{err}</span>}
    </div>
  );
}

/** The CRM Admin's search on the «الخطة العلاجية» page: any lead of the company, examined or not, and its switch. */
export function PlanLeadSearch({ planWord, leadWord, unitWord }: { planWord: string; leadWord: string; unitWord: string }) {
  const [allowed, setAllowed] = useState(false);
  const [text, setText] = useState('');
  const [leads, setLeads] = useState<PlanLead[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiRequest<{ allowed: boolean }>('/plan-leads').then((r) => setAllowed(!!r?.allowed)).catch(() => setAllowed(false)); }, []);

  useEffect(() => {
    if (!allowed) return;
    const q = text.trim();
    if (q.length < 2) { setLeads([]); setError(null); return; }
    let live = true;
    const h = setTimeout(() => {
      setLoading(true);
      apiRequest<{ leads: PlanLead[] }>(`/plan-leads?${new URLSearchParams({ q })}`)
        .then((r) => { if (live) { setLeads(r.leads ?? []); setError(null); } })
        .catch((e) => { if (live) { setLeads([]); setError(e instanceof Error ? e.message : 'حدث خطأ'); } })
        .finally(() => { if (live) setLoading(false); });
    }, 300);
    return () => { live = false; clearTimeout(h); };
  }, [text, allowed]);

  if (!allowed) return null;
  return (
    <section className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
      <h3 style={{ margin: 0 }}>تسجيل بداية {planWord} لأي {leadWord}</h3>
      <p className="hint" style={{ margin: 0 }}>للـ CRM Admin فقط: ابحث عن أي {leadWord} بالاسم أو الرقم وسجّل أنه بدأ {planWord}، حتى لو لم يُسجَّل له كشف.</p>
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={`اسم ${leadWord} أو رقمه`} />
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      {loading && <p className="hint">جارٍ البحث…</p>}
      {!loading && text.trim().length >= 2 && leads.length === 0 && !error && <p className="hint">لا يوجد {leadWord} بهذا الاسم أو الرقم.</p>}
      {leads.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>{leadWord}</th><th>الجوال</th><th>{unitWord}</th><th>الحملة</th><th>{planWord}</th></tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.leadId}>
                  <td><Link href={`/leads/${l.leadId}`}>{l.name ?? '—'}</Link></td>
                  <td dir="ltr" className="nowrap">{l.phone ?? '—'}</td>
                  <td>{l.doctorName ?? '—'}</td>
                  <td>{l.campaignName ?? <span className="hint">—</span>}</td>
                  <td><PlanLeadButton lead={l} planWord={planWord} onChange={(n) => setLeads((all) => all.map((x) => (x.leadId === n.leadId ? n : x)))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

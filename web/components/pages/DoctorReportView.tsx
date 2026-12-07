'use client';

import { useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { useTerms } from '../shell/TermsProvider';
import { Select } from '../ui/Select';
import { DoctorCampaigns, type DoctorCampaignRow } from './DoctorCampaigns';
import { DateField } from '../ui/DatePicker';

interface Report {
  period: { from: string; to: string };
  doctor: { name: string; city: string | null };
  leads: { total: number; allTime: number; byStatus: { status: string; label: string; n: number; pct: number }[]; interested: number; veryInterested?: number; interestedOnly?: number; notInterested: number; bySource: { source?: string; label?: string; n: number }[] };
  bookings: { made: number; madeCancelled: number; visits: { total: number; examined: number; noShow?: number; cancelled?: number } };
  cases: { examined: number; started: number };
  funnel: { bookedPct: number; examinedPct: number; startedPct: number };
  services: { name: string; leads: number; booked: number; examined: number; byStatus?: Record<string, number> }[];
  campaigns?: DoctorCampaignRow[];
  ai?: { summary?: string; text?: string } | string | null;
}

/** The name the API gives leads uploaded with no service picked. */
const NO_SERVICE = 'غير محدد';
const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

/** تقرير الدكتور on GET /api/doctors/:id/report: leads by status, bookings, visits and plans started for a period. */
export function DoctorReportView({ doctors, terms }: { doctors: Doctor[]; terms: { unit: string } }) {
  const t = useTerms();
  const today = cairoToday();
  const [doctorId, setDoctorId] = useState('');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    setR(null); setError(null);
    if (!doctorId) return;
    apiRequest<Report>(`/doctors/${doctorId}/report?from=${from}&to=${to}`).then(setR).catch((e) => setError(e instanceof Error ? e.message : 'حدث خطأ'));
  }, [doctorId, from, to]);

  // Only the statuses some service actually has get a column, in the report's own order.
  const statusCols = r ? r.leads.byStatus.filter((st) => r.services.some((sv) => (sv.byStatus?.[st.status] ?? 0) > 0)) : [];
  const print = () => {
    const was = document.title;
    if (r) document.title = `تقرير ${r.doctor.name} ${r.period.from} إلى ${r.period.to}`.replace(/[\\/:*?"<>|]/g, '-');
    const restore = () => { document.title = was; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 4000);
  };
  const ai = r?.ai ? (typeof r.ai === 'string' ? r.ai : r.ai.summary ?? r.ai.text ?? null) : null;
  return (
    <div className="report-root" style={{ display: 'grid', gap: 16 }}>
      <div className="card no-print" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label={terms.unit}>
          <option value="">اختر {terms.unit}…</option>
          {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>من <DateField value={from} max={to || undefined} onChange={setFrom} aria-label="من" /></span>
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>إلى <DateField value={to} min={from || undefined} onChange={setTo} aria-label="إلى" /></span>
        {r && <button type="button" onClick={print}>طباعة</button>}
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      {r && (
        <>
          <header className="print-only report-head">
            <h2>تقرير {r.doctor.name}{r.doctor.city ? ` — ${r.doctor.city}` : ''}</h2>
            <p>من {r.period.from} إلى {r.period.to} · أُعد في {today}</p>
          </header>
          <div className="tiles">
            <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">{t.clients} في المدة</div><div className="value">{r.leads.total}</div><div className="pct">من {r.leads.allTime} إجمالي</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">{t.status_very_interested ?? 'مهتم جدًا'}</div><div className="value">{r.leads.veryInterested ?? 0}</div><div className="pct">{pctOf(r.leads.veryInterested ?? 0, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">{t.status_interested}</div><div className="value">{r.leads.interestedOnly ?? r.leads.interested}</div><div className="pct">{pctOf(r.leads.interestedOnly ?? r.leads.interested, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">{t.status_not_interested ?? 'غير مهتم'}</div><div className="value">{r.leads.notInterested}</div><div className="pct">{pctOf(r.leads.notInterested, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--teal)' }} /><div className="label">{t.bookings}</div><div className="value">{r.bookings.made}</div><div className="pct">{r.funnel.bookedPct}% من العملاء</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--violet)' }} /><div className="label">{t.status_examined}</div><div className="value">{r.bookings.visits.examined}</div><div className="pct">{r.funnel.examinedPct}% من {t.visits}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">{t.status_no_show}</div><div className="value">{r.bookings.visits.noShow ?? 0}</div><div className="pct">{pctOf(r.bookings.visits.noShow ?? 0, r.bookings.visits.total)}% من {t.visits}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">{t.bookings} أُلغيت</div><div className="value">{r.bookings.madeCancelled}</div><div className="pct">{pctOf(r.bookings.madeCancelled, r.bookings.made)}% من {t.bookings}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">بدأ خطة</div><div className="value">{r.cases.started}</div><div className="pct">{r.funnel.startedPct}% من {t.status_examined}</div></div>
          </div>
          <section className="card" style={{ padding: 16 }}>
            <h3>العملاء حسب الحالة</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {r.leads.byStatus.filter((s) => s.n > 0).map((s) => (
                <div key={s.status} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 70px', gap: 10, alignItems: 'center' }}>
                  <span>{s.label}</span>
                  <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-3)' }}><div style={{ width: `${s.pct}%`, height: '100%', borderRadius: 4, background: 'var(--brand)' }} /></div>
                  <span className="hint" dir="ltr">{s.n} · {s.pct}%</span>
                </div>
              ))}
            </div>
          </section>
          <DoctorCampaigns rows={r.campaigns ?? []} words={{ examined: t.attended, plan: `بدأوا ${t.plan}` }} />
          <section className="card" style={{ padding: 16 }}>
            <h3>الخدمات</h3>
            <div className="table-wrap">
              <table className="report-services">
                <thead>
                  <tr>
                    <th>الخدمة</th><th>العملاء</th>
                    {statusCols.map((st) => <th key={st.status}>{st.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {r.services.map((sv) => (
                    <tr key={sv.name}>
                      <td>{sv.name === NO_SERVICE ? <span className="hint">بدون خدمة</span> : sv.name}</td><td><b>{sv.leads}</b></td>
                      {statusCols.map((st) => <td key={st.status}>{sv.byStatus?.[st.status] || '—'}</td>)}
                    </tr>
                  ))}
                  {r.services.length === 0 && <tr><td colSpan={2 + statusCols.length} className="hint">لا توجد خدمات في المدة</td></tr>}
                </tbody>
                {r.services.length > 1 && (
                  <tfoot>
                    <tr>
                      <th>الإجمالي</th><th>{r.services.reduce((a, sv) => a + sv.leads, 0)}</th>
                      {statusCols.map((st) => <th key={st.status}>{r.services.reduce((a, sv) => a + (sv.byStatus?.[st.status] ?? 0), 0)}</th>)}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {r.services.some((sv) => sv.name === NO_SERVICE) && (
              <p className="hint" style={{ margin: '8px 0 0' }}>«بدون خدمة»: عملاء رُفعوا دون تحديد الخدمة.</p>
            )}
          </section>
          {ai && <section className="card" style={{ padding: 16 }}><h3>ملخص ذكي</h3><p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{ai}</p></section>}
          <section className="card report-note" style={{ padding: 16 }}>
            <h3>ملاحظات</h3>
            <textarea className="no-print" value={note} onChange={(e) => setNote(e.target.value)} rows={4} placeholder="اكتب ملاحظاتك هنا لتُطبع أسفل التقرير" style={{ width: '100%' }} />
            {note.trim() && <p className="print-only" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{note}</p>}
          </section>
        </>
      )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { useReportNote } from '../../lib/useReportNote';
import { useTerms } from '../shell/TermsProvider';
import { Select } from '../ui/Select';
import { DoctorCampaigns, type DoctorCampaignRow } from './DoctorCampaigns';
import { DateField, doctorSince, useDateFloor } from '../ui/DatePicker';
import { useToasts } from '../ui/useToasts';

interface Report {
  period: { from: string; to: string };
  doctor: { name: string; city: string | null };
  leads: { total: number; allTime: number; returned?: number; registrations?: number; byStatus: { status: string; label: string; n: number; pct: number }[]; interested: number; veryInterested?: number; interestedOnly?: number; notInterested: number; bySource: { source?: string; label?: string; n: number }[] };
  bookings: { made: number; madeCancelled: number; visits: { total: number; examined: number; noShow?: number; cancelled?: number } };
  cases: { examined: number; started: number; startedList?: StartedCase[] };
  /** A clinic's examinations in the period; absent for other industries. */
  examinations?: Examination[];
  funnel: { bookedPct: number; examinedPct: number; startedPct: number };
  services: { name: string; leads: number; booked: number; examined: number; started?: number; byStatus?: Record<string, number> }[];
  campaigns?: DoctorCampaignRow[];
  ai?: { summary?: string; text?: string } | string | null;
}

/** A client who started the plan in the period, with the service they came for. */
interface StartedCase { id: number; name: string | null; phone: string | null; day: string; startedOn: string | null; employee: string | null; service: string }

/** One examination (a visit marked «تم الكشف»): the service, who examined, the day, the lead and the call-centre rep responsible. */
interface Examination { id: number; day: string | null; leadId: number; name: string | null; phone: string | null; service: string; doctor: string | null; rep: string | null }

/** The name the API gives leads uploaded with no service picked. */
const NO_SERVICE = 'غير محدد';
/** Faint, see-through tints (they sit on light and dark surfaces alike), one per service in the examinations list. */
const SERVICE_TINTS = [210, 145, 30, 280, 340, 180, 55, 0].map((h) => ({ bg: `hsl(${h} 75% 55% / 0.09)`, edge: `hsl(${h} 70% 45% / 0.55)` }));
const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

/** تقرير الدكتور on GET /api/doctors/:id/report: leads by status, bookings, visits and plans started for a period. */
export function DoctorReportView({ doctors, terms, clinic = false, canWrite = true }: { doctors: Doctor[]; terms: { unit: string }; clinic?: boolean; canWrite?: boolean }) {
  const t = useTerms();
  const today = cairoToday();
  const [doctorId, setDoctorId] = useState('');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { toast, toasts } = useToasts();
  const saved = useReportNote(doctorId, (message) => toast(message, 'bad'));
  const note = saved.note;
  const [svcFilter, setSvcFilter] = useState<string | null>(null);
  // days before the chosen doctor joined the system cannot be picked, and «من» never starts before them
  const since = doctorSince(doctors.find((d) => String(d.id) === doctorId));
  useDateFloor(since, from, setFrom);
  useDateFloor(since, to, setTo);

  useEffect(() => {
    setR(null); setError(null); setSvcFilter(null);
    if (!doctorId) return;
    if (since && (from < since || to < since)) return; // the floor moves the day first; this runs again then
    apiRequest<Report>(`/doctors/${doctorId}/report?from=${from}&to=${to}`).then(setR).catch((e) => setError(e instanceof Error ? e.message : 'حدث خطأ'));
  }, [doctorId, from, to, since]);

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
  const planWord = `بدأ ${t.plan ?? 'الخطة'}`;
  const startedList = r?.cases.startedList ?? [];
  // how many started each service, most first
  const startedByService = Object.entries(startedList.reduce<Record<string, number>>((a, c) => ({ ...a, [c.service]: (a[c.service] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const showStartedCol = !!r && r.services.some((sv) => (sv.started ?? 0) > 0);
  // the started plans sit under «تم الكشف» in the breakdown: they are examined clients who went further
  const statusBars: { status: string; label: string; n: number; pct: number | null; plan?: boolean }[] = r ? r.leads.byStatus.filter((s) => s.n > 0) : [];
  if (r && r.cases.started > 0) {
    const at = statusBars.findIndex((s) => s.status === 'examined');
    statusBars.splice(at < 0 ? statusBars.length : at + 1, 0, { status: 'plan_started', label: planWord, n: r.cases.started, pct: pctOf(r.cases.started, r.leads.total), plan: true });
  }
  // the examinations list is a clinic's only
  const examinations = clinic ? r?.examinations ?? null : null;
  const examinedByService = Object.entries((examinations ?? []).reduce<Record<string, number>>((a, x) => ({ ...a, [x.service]: (a[x.service] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  // each service keeps one faint tint (its chip and its rows), so the services tell apart at a glance
  const tintOf = (name: string) => SERVICE_TINTS[Math.max(0, examinedByService.findIndex(([n]) => n === name)) % SERVICE_TINTS.length];
  const shownExams = (examinations ?? []).filter((x) => !svcFilter || x.service === svcFilter);
  const goStarted = () => document.getElementById('report-started')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const ai = r?.ai ? (typeof r.ai === 'string' ? r.ai : r.ai.summary ?? r.ai.text ?? null) : null;
  return (
    <div className="report-root" style={{ display: 'grid', gap: 16 }}>
      <div className="card no-print" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label={terms.unit}>
          <option value="">اختر {terms.unit}…</option>
          {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>من <DateField value={from} min={since} max={to || undefined} onChange={setFrom} aria-label="من" /></span>
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>إلى <DateField value={to} min={from || since} onChange={setTo} aria-label="إلى" /></span>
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
            {(r.leads.returned ?? 0) > 0 && (
              <div className="tile" title="سجّلوا مجددًا وأرقامهم موجودة في النظام من قبل"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">مسترجع</div><div className="value">{r.leads.returned}</div><div className="pct">إجمالي التسجيلات {r.leads.registrations ?? r.leads.total + (r.leads.returned ?? 0)}</div></div>
            )}
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">{t.status_very_interested ?? 'مهتم جدًا'}</div><div className="value">{r.leads.veryInterested ?? 0}</div><div className="pct">{pctOf(r.leads.veryInterested ?? 0, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">{t.status_interested}</div><div className="value">{r.leads.interestedOnly ?? r.leads.interested}</div><div className="pct">{pctOf(r.leads.interestedOnly ?? r.leads.interested, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">{t.status_not_interested ?? 'غير مهتم'}</div><div className="value">{r.leads.notInterested}</div><div className="pct">{pctOf(r.leads.notInterested, r.leads.total)}% من {t.clients}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--teal)' }} /><div className="label">{t.bookings}</div><div className="value">{r.bookings.made}</div><div className="pct">{r.funnel.bookedPct}% من العملاء</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--violet)' }} /><div className="label">{t.status_examined}</div><div className="value">{r.bookings.visits.examined}</div><div className="pct">{r.funnel.examinedPct}% من {t.visits}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">{t.status_no_show}</div><div className="value">{r.bookings.visits.noShow ?? 0}</div><div className="pct">{pctOf(r.bookings.visits.noShow ?? 0, r.bookings.visits.total)}% من {t.visits}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">{t.bookings} أُلغيت</div><div className="value">{r.bookings.madeCancelled}</div><div className="pct">{pctOf(r.bookings.madeCancelled, r.bookings.made)}% من {t.bookings}</div></div>
            <div className={`tile${startedList.length ? ' clickable' : ''}`} role={startedList.length ? 'button' : undefined} tabIndex={startedList.length ? 0 : undefined}
              onClick={startedList.length ? goStarted : undefined} onKeyDown={(e) => { if (startedList.length && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); goStarted(); } }}
              title={startedList.length ? 'عرض الأسماء والخدمات' : undefined}>
              <span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">{planWord}</div><div className="value">{r.cases.started}</div><div className="pct">{r.funnel.startedPct ?? 0}% من {t.status_examined}</div>
            </div>
          </div>
          <section className="card" style={{ padding: 16 }}>
            <h3>العملاء حسب الحالة</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {statusBars.map((s) => (
                <div key={s.status} onClick={s.plan ? goStarted : undefined} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 70px', gap: 10, alignItems: 'center', cursor: s.plan ? 'pointer' : undefined }}>
                  <span style={s.plan ? { fontWeight: 700, color: 'var(--warning)' } : undefined}>{s.label}</span>
                  <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-3)' }}><div style={{ width: `${s.pct ?? 0}%`, height: '100%', borderRadius: 4, background: s.plan ? 'var(--warning)' : 'var(--brand)' }} /></div>
                  <span className="hint" dir="ltr">{s.n} · {s.pct}%</span>
                </div>
              ))}
            </div>
          </section>
          {startedList.length > 0 && (
            <section id="report-started" className="card" style={{ padding: 16, scrollMarginTop: 80 }}>
              <h3>{`بدأوا ${t.plan ?? 'الخطة'}`} ({startedList.length})</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '0 0 12px' }}>
                {startedByService.map(([name, n]) => (
                  <span key={name} className="chip" style={{ padding: '4px 10px', borderRadius: 999, background: 'var(--surface-3)', fontSize: 13 }}>
                    {name === NO_SERVICE ? 'بدون خدمة' : name}: <b>{n}</b>
                  </span>
                ))}
              </div>
              <div className="table-wrap">
                <table className="report-services">
                  <thead><tr><th>الاسم</th><th>الهاتف</th><th>{t.service ?? 'الخدمة'}</th><th>تاريخ البدء</th><th>تاريخ {t.visit ?? 'الكشف'}</th><th>الموظف</th></tr></thead>
                  <tbody>
                    {startedList.map((c) => (
                      <tr key={c.id}>
                        <td><b>{c.name || '—'}</b></td>
                        <td dir="ltr" style={{ textAlign: 'start' }}>{c.phone || '—'}</td>
                        <td>{c.service === NO_SERVICE ? <span className="hint">بدون خدمة</span> : <b>{c.service}</b>}</td>
                        <td>{c.startedOn || '—'}</td>
                        <td>{c.day || '—'}</td>
                        <td>{c.employee || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {examinations && (
            <section id="report-examinations" className="card" style={{ padding: 16 }}>
              <h3>الكشوفات التي تمت ({examinations.length})</h3>
              {examinedByService.length > 1 && (
                <div className="no-print" role="group" aria-label="تصفية حسب الخدمة" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '0 0 12px' }}>
                  <button type="button" className="chip" aria-pressed={!svcFilter} onClick={() => setSvcFilter(null)}
                    style={{ padding: '4px 12px', borderRadius: 999, fontSize: 13, cursor: 'pointer', border: `1px solid ${!svcFilter ? 'var(--brand)' : 'transparent'}`, background: 'var(--surface-3)', fontWeight: !svcFilter ? 700 : 400 }}>
                    الكل: <b>{examinations.length}</b>
                  </button>
                  {examinedByService.map(([name, n]) => {
                    const on = svcFilter === name;
                    const tint = tintOf(name);
                    return (
                      <button key={name} type="button" className="chip" aria-pressed={on} onClick={() => setSvcFilter(on ? null : name)}
                        style={{ padding: '4px 12px', borderRadius: 999, fontSize: 13, cursor: 'pointer', background: tint.bg, border: `1px solid ${on ? tint.edge : 'transparent'}`, fontWeight: on ? 700 : 400 }}>
                        {name === NO_SERVICE ? 'بدون خدمة' : name}: <b>{n}</b>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="table-wrap">
                <table className="report-services">
                  <thead><tr><th>اسم العميل</th><th>الخدمة</th><th>تاريخ الكشف</th><th>موظف الكول سنتر</th></tr></thead>
                  <tbody>
                    {shownExams.map((x) => {
                      const tint = tintOf(x.service);
                      return (
                        <tr key={x.id} style={{ background: tint.bg }}>
                          <td style={{ boxShadow: `inset -3px 0 0 ${tint.edge}` }}><b>{x.name || '—'}</b></td>
                          <td>{x.service === NO_SERVICE ? <span className="hint">بدون خدمة</span> : x.service}</td>
                          <td><span dir="ltr">{x.day || '—'}</span></td>
                          <td>{x.rep || '—'}</td>
                        </tr>
                      );
                    })}
                    {shownExams.length === 0 && <tr><td colSpan={4} className="hint">لا توجد كشوفات في المدة</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <DoctorCampaigns rows={r.campaigns ?? []} words={{ examined: t.attended, plan: `بدأوا ${t.plan}` }} />
          <section className="card" style={{ padding: 16 }}>
            <h3>الخدمات</h3>
            <div className="table-wrap">
              <table className="report-services">
                <thead>
                  <tr>
                    <th>الخدمة</th><th>العملاء</th>
                    {statusCols.map((st) => <th key={st.status}>{st.label}</th>)}
                    {showStartedCol && <th>{planWord}</th>}
                  </tr>
                </thead>
                <tbody>
                  {r.services.map((sv) => (
                    <tr key={sv.name}>
                      <td>{sv.name === NO_SERVICE ? <span className="hint">بدون خدمة</span> : sv.name}</td><td><b>{sv.leads}</b></td>
                      {statusCols.map((st) => <td key={st.status}>{sv.byStatus?.[st.status] || '—'}</td>)}
                      {showStartedCol && <td>{sv.started ? <b style={{ color: 'var(--warning)' }}>{sv.started}</b> : '—'}</td>}
                    </tr>
                  ))}
                  {r.services.length === 0 && <tr><td colSpan={2 + statusCols.length + (showStartedCol ? 1 : 0)} className="hint">لا توجد خدمات في المدة</td></tr>}
                </tbody>
                {r.services.length > 1 && (
                  <tfoot>
                    <tr>
                      <th>الإجمالي</th><th>{r.services.reduce((a, sv) => a + sv.leads, 0)}</th>
                      {statusCols.map((st) => <th key={st.status}>{r.services.reduce((a, sv) => a + (sv.byStatus?.[st.status] ?? 0), 0)}</th>)}
                      {showStartedCol && <th>{r.services.reduce((a, sv) => a + (sv.started ?? 0), 0)}</th>}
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
            <textarea className="no-print" value={note} onChange={(e) => saved.change(e.target.value)} onBlur={saved.flush} rows={4} maxLength={10000} readOnly={!canWrite} aria-label="ملاحظات"
              disabled={saved.state === 'loading' || saved.state === 'unloaded'} placeholder={saved.state === 'loading' ? 'جارٍ التحميل…' : 'اكتب ملاحظاتك هنا لتُطبع أسفل التقرير'} style={{ width: '100%' }} />
            <p className="hint no-print" role="status" style={{ margin: '6px 0 0', color: saved.error ? 'var(--critical)' : undefined }}>
              {saved.error
                ? <>{saved.state === 'unloaded' ? 'لم تُحمَّل الملاحظات' : 'لم تُحفظ الملاحظات'}: {saved.error} <button type="button" className="link-btn" onClick={saved.retry}>إعادة المحاولة</button></>
                : saved.state === 'dirty' || saved.state === 'saving' ? 'جارٍ الحفظ…' : saved.state === 'saved' ? 'تم الحفظ ✓' : canWrite ? 'تُحفظ تلقائيًا، وتبقى مع هذا التقرير في كل المدد، ويراها كل من يفتحه.' : null}
            </p>
            {note.trim() && <p className="print-only" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{note}</p>}
          </section>
        </>
      )}
      {toasts}
    </div>
  );
}

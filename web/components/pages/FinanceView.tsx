'use client';

import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { doctorSince, MonthField, useDateFloor } from '../ui/DatePicker';

interface Case { id: number; day: string; doctorId: number | null; clinicName: string | null; caseName: string | null; phone: string | null; employeeId: number | null; employeeName: string | null; arrived: boolean; planStarted: boolean; planStartedOn: string | null; notes: string | null; leadId: number | null; bonusPaidAt: string | null; flags: string | null; planReportedByName?: string | null }
interface Employee { id: number; name: string; salary: number | null; joinedOn: string | null; status: string; groupName: string | null; bonus: number | null; planStartedThisMonth: number; needsData: boolean; doctorIds?: number[] }
interface Opt { id: number; name: string; since?: string }
interface SumRow { key: string; name: string; total: number; started: number; paid: number; unpaid: number }

const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 7);
const earns = (c: Case) => c.planStarted && c.arrived;

/** حسابات الموظفين: the month's cases (examined, plan started, bonus paid) and who brought each, on /api/finance. */
export function FinanceView({ planWord, canManage = false }: { planWord: string; canManage?: boolean }) {
  const t = useTerms();
  const [tick, setTick] = useState(0);
  const [month, setMonth] = useState(thisMonth());
  const [q, setQ] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [plan, setPlan] = useState('');
  const [flagged, setFlagged] = useState(false);
  const [doctors, setDoctors] = useState<Opt[]>([]);
  // a chosen doctor's months start with the month it joined the system
  const [staff, setStaff] = useState<Employee[]>([]);
  // and a chosen employee's with the month they joined
  const empMonth = staff.find((e) => String(e.id) === employeeId)?.joinedOn?.slice(0, 7);
  const docMonth = doctors.find((d) => String(d.id) === doctorId)?.since?.slice(0, 7);
  const sinceMonth = docMonth && empMonth ? (docMonth > empMonth ? docMonth : empMonth) : docMonth || empMonth;
  useDateFloor(sinceMonth, month, setMonth);
  const [cases, setCases] = useState<Case[] | null>(null);
  const [flagLabels, setFlagLabels] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'حدث خطأ');

  async function patchCase(c: Case, body: Record<string, boolean>) {
    setBusy(c.id);
    try { await apiRequest(`/finance/cases/${c.id}`, { method: 'PATCH', body }); setTick((n) => n + 1); }
    catch (e) { fail(e); }
    finally { setBusy(null); }
  }

  // the filter lists: every unit, and every employee with the units they work
  useEffect(() => {
    apiRequest<any[]>('/doctors').then((d) => setDoctors((d ?? []).map((x) => ({ id: Number(x.id), name: String(x.name), since: doctorSince(x) })))).catch(() => setDoctors([]));
    apiRequest<{ employees: Employee[] }>('/finance/employees').then((d) => setStaff(d.employees)).catch(() => setStaff([]));
  }, []);

  useEffect(() => {
    setError(null);
    const p = new URLSearchParams({ month });
    if (q.trim()) p.set('q', q.trim());
    if (doctorId) p.set('doctorId', doctorId);
    if (employeeId) p.set('employeeId', employeeId);
    if (plan) p.set('plan', plan);
    if (flagged) p.set('flagged', '1');
    apiRequest<{ cases: Case[]; flagLabels?: Record<string, string> }>(`/finance/cases?${p}`)
      .then((d) => { setCases(d.cases); setFlagLabels(d.flagLabels ?? {}); }).catch(fail);
  }, [month, q, doctorId, employeeId, plan, flagged, tick]);

  // with a unit picked, only the Setters who work it (linked to it, or credited with one of its cases)
  // stopped staff never show in the filter (the server leaves them out too)
  const staffOpts = useMemo(() => {
    if (!doctorId) return staff.filter((e) => e.status === 'active');
    const id = Number(doctorId);
    return staff.filter((e) => e.status === 'active' && (e.doctorIds ?? []).includes(id));
  }, [staff, doctorId]);

  const summary = useMemo(() => {
    const map = new Map<string, SumRow>();
    for (const c of cases ?? []) {
      const key = c.employeeId != null ? String(c.employeeId) : `x:${c.employeeName ?? ''}`;
      const r = map.get(key) ?? { key, name: c.employeeName || 'دون موظف', total: 0, started: 0, paid: 0, unpaid: 0 };
      r.total++;
      if (earns(c)) { r.started++; if (c.bonusPaidAt) r.paid++; else r.unpaid++; }
      map.set(key, r);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [cases]);
  const sum = summary.reduce((a, r) => ({ total: a.total + r.total, started: a.started + r.started, paid: a.paid + r.paid, unpaid: a.unpaid + r.unpaid }), { total: 0, started: 0, paid: 0, unpaid: 0 });
  const filtered = !!(doctorId || employeeId || plan || flagged || q.trim());

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong>{t.cases}</strong>
        <span style={{ marginInlineStart: 'auto' }}><MonthField value={month} min={sinceMonth} onChange={setMonth} aria-label="الشهر" /></span>
      </div>

      {(
        <div className="card fin-filters" role="search" aria-label={`تصفية ${t.cases}`}>
          <label><span>{t.place}</span>
            <Select value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setEmployeeId(''); }}>
              <option value="">كل {t.places}</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </label>
          <label><span>الموظف</span>
            <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">{doctorId ? `كل موظفي ${withAl(t.place)}` : 'كل الموظفين'}</option>
              {staffOpts.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
          </label>
          <label><span>{planWord}</span>
            <Select value={plan} onChange={(e) => setPlan(e.target.value)}>
              <option value="">الكل</option>
              <option value="1">بدأت</option>
              <option value="0">لم تبدأ بعد</option>
            </Select>
          </label>
          <label className="fin-check"><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> تحتاج مراجعة</label>
          <label className="fin-search"><span>بحث (في كل الشهور)</span>
            <input type="search" placeholder="الاسم أو الجوال" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {filtered && <button type="button" onClick={() => { setDoctorId(''); setEmployeeId(''); setPlan(''); setFlagged(false); setQ(''); }}>مسح التصفية</button>}
          {doctorId && staffOpts.length === 0 && <p className="hint fin-note">لا يوجد موظف مربوط بهذا {t.place} ولا له {t.cases} عنده.</p>}
        </div>
      )}
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}

      {cases && (
        <>
          <p className="hint fin-note">
            {q.trim() ? `البحث يشمل كل ${t.cases} مهما كان شهرها.` : `يظهر هنا كل ${t.case} تم ${withAl(t.visit)} في الشهر أو بدأت ${planWord} فيه.`}
            {' '}علامة «بدأت» يسجّلها الموظف من الهاتف أو الإدارة من هنا، وعليها يُحسب البونص.
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الموظف</th><th>إجمالي {t.cases}</th><th>بدأت {planWord}</th><th>دُفع البونص</th><th>لم يُدفع بعد</th></tr></thead>
              <tbody>
                {summary.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد {t.cases} مطابقة.</td></tr>}
                {summary.map((r) => (
                  <tr key={r.key}>
                    <td>{r.name}</td>
                    <td>{r.total}</td>
                    <td style={{ color: r.started ? 'var(--good)' : undefined }}>{r.started}</td>
                    <td>{r.paid}</td>
                    <td style={{ color: r.unpaid ? 'var(--critical)' : undefined, fontWeight: r.unpaid ? 600 : undefined }}>{r.unpaid}</td>
                  </tr>
                ))}
                {summary.length > 1 && (
                  <tr className="fin-total"><td><b>الإجمالي</b></td><td><b>{sum.total}</b></td><td><b>{sum.started}</b></td><td><b>{sum.paid}</b></td><td><b>{sum.unpaid}</b></td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{withAl(t.visit)}</th><th>{withAl(t.place)}</th><th>{withAl(t.case)}</th><th>الجوال</th><th>الموظف</th><th>{planWord}</th><th>بونص {withAl(t.case)}</th><th>ملاحظات</th></tr></thead>
              <tbody>
                {cases.length === 0 && <tr><td colSpan={8} className="hint">لا يوجد {t.cases} مطابقة.</td></tr>}
                {cases.map((c) => {
                  const flags = (c.flags || '').split(',').filter(Boolean).map((f) => flagLabels[f] || f);
                  return (
                    <tr key={c.id} style={c.arrived ? undefined : { opacity: 0.55 }}>
                      <td className="nowrap">{c.day}</td>
                      <td>{c.clinicName ?? '—'}</td>
                      <td>
                        {c.leadId ? <Link href={`/leads/${c.leadId}`}>{c.caseName ?? '—'}</Link> : c.caseName ?? '—'}
                        {flags.length > 0 && <div className="hint" style={{ color: 'var(--warning)' }}>⚠ {flags.join('، ')}</div>}
                        {!c.arrived && <div className="hint">أُلغي {withAl(t.visit)}، غير محسوبة</div>}
                      </td>
                      <td dir="ltr" className="nowrap">{c.phone ?? '—'}</td>
                      <td>{c.employeeId ? c.employeeName ?? '—' : <span style={{ color: 'var(--warning)' }}>{c.employeeName || 'دون موظف'}<div className="hint">لن يُحسب بونصها لأحد</div></span>}</td>
                      <td className="nowrap">
                        {canManage ? (
                          <button type="button" className={c.planStarted ? 'primary' : ''} disabled={busy === c.id}
                            title={c.planStarted ? `اضغط لإلغاء بداية ${planWord}` : `اضغط عندما تبدأ ${withAl(t.case)} ${planWord}`}
                            onClick={() => patchCase(c, { planStarted: !c.planStarted })}>
                            {c.planStarted ? <>بدأت ✓ <bdi>{c.planStartedOn ?? ''}</bdi></> : 'لم تبدأ'}
                          </button>
                        ) : <span style={{ color: c.planStarted ? 'var(--good)' : undefined }}>{c.planStarted ? <>بدأت <bdi>{c.planStartedOn ?? ''}</bdi></> : '—'}</span>}
                        {c.planStarted && c.planReportedByName && <div className="hint">سجّلها {c.planReportedByName}</div>}
                      </td>
                      <td className="nowrap">
                        {earns(c) || c.bonusPaidAt ? (
                          canManage ? (
                            <button type="button" className={c.bonusPaidAt ? 'primary' : ''} disabled={busy === c.id}
                              title={c.bonusPaidAt ? `دُفع ${c.bonusPaidAt.slice(0, 10)}، اضغط إن سُجّل خطأً` : 'اضغط عند دفع بونص هذه الحالة للموظف'}
                              onClick={() => patchCase(c, { bonusPaid: !c.bonusPaidAt })}>
                              {c.bonusPaidAt ? 'دُفع البونص ✓' : 'تم دفع البونص'}
                            </button>
                          ) : <span>{c.bonusPaidAt ? 'دُفع ✓' : 'لم يُدفع'}</span>
                        ) : '—'}
                      </td>
                      <td style={{ whiteSpace: 'normal', maxWidth: 220 }} className="hint">{c.notes ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

    </div>
  );
}

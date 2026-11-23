'use client';

import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';

interface PayLine { employeeId: number; name: string; workDays: number; monthDays: number; salaryDue: number; planStarted: number; caseBonus: number; extraBonus: number; total: number; salaryPaidAt: string | null; bonusPaidAt: string | null; needsData: boolean }
interface Payroll { month: string; payroll: PayLine[]; totals: Record<string, number> }

interface Case { id: number; day: string; clinicName: string | null; caseName: string | null; phone: string | null; employeeName: string | null; arrived: boolean; planStarted: boolean; planStartedOn: string | null; notes: string | null; leadId: number | null; bonusPaidAt: string | null; flags: string | null }
interface Employee { id: number; name: string; salary: number | null; joinedOn: string | null; status: string; groupName: string | null; bonus: number | null; planStartedThisMonth: number; needsData: boolean }

const money = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US'));
const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 7);

/** حسابات الموظفين: the accounts' cases (examined, plan started, bonus paid) and the employees behind them, on /api/finance. */
export function FinanceView({ planWord, canManage = false }: { planWord: string; canManage?: boolean }) {
  const t = useTerms();
  const [tab, setTab] = useState<'cases' | 'employees' | 'payroll'>('cases');
  const [pay, setPay] = useState<Payroll | null>(null);
  const [tick, setTick] = useState(0);

  async function mark(employeeId: number, field: 'salaryPaid' | 'bonusPaid', value: boolean) {
    try { await apiRequest('/finance/payroll', { method: 'PUT', body: { month, employeeId, [field]: value } }); setTick((n) => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'حدث خطأ'); }
  }
  const [month, setMonth] = useState(thisMonth());
  const [q, setQ] = useState('');
  const [cases, setCases] = useState<Case[] | null>(null);
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'حدث خطأ');
    if (tab === 'cases') {
      const p = new URLSearchParams({ month });
      if (q.trim()) p.set('q', q.trim());
      apiRequest<{ cases: Case[] }>(`/finance/cases?${p}`).then((d) => setCases(d.cases)).catch(fail);
    } else if (tab === 'payroll') {
      apiRequest<Payroll>(`/finance/payroll?month=${month}`).then(setPay).catch(fail);
    } else {
      apiRequest<{ employees: Employee[] }>('/finance/employees').then((d) => setEmployees(d.employees)).catch(fail);
    }
  }, [tab, month, q, tick]);

  const started = (cases ?? []).filter((c) => c.planStarted).length;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className={tab === 'cases' ? 'primary' : ''} onClick={() => setTab('cases')}>{t.cases}</button>
        <button type="button" className={tab === 'employees' ? 'primary' : ''} onClick={() => setTab('employees')}>الموظفين</button>
        <button type="button" className={tab === 'payroll' ? 'primary' : ''} onClick={() => setTab('payroll')}>المرتبات</button>
        {tab === 'payroll' && <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="الشهر" />}
        {tab === 'cases' && (
          <>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="الشهر" />
            <input type="search" placeholder="بحث بالاسم أو الجوال" value={q} onChange={(e) => setQ(e.target.value)} />
          </>
        )}
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}

      {tab === 'cases' && cases && (
        <>
          <div className="tiles">
            <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">حالات</div><div className="value">{cases.length}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">بدأ {planWord}</div><div className="value">{started}</div></div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>اليوم</th><th>{withAl(t.case)}</th><th>الجوال</th><th>{withAl(t.place)}</th><th>الموظف</th><th>حضر</th><th>{planWord}</th></tr></thead>
              <tbody>
                {cases.length === 0 && <tr><td colSpan={7} className="hint">لا يوجد حالات في هذا الشهر.</td></tr>}
                {cases.map((c) => (
                  <tr key={c.id}>
                    <td className="nowrap">{c.day}</td>
                    <td>{c.leadId ? <Link href={`/leads/${c.leadId}`}>{c.caseName}</Link> : c.caseName}</td>
                    <td dir="ltr" className="nowrap">{c.phone ?? '—'}</td>
                    <td>{c.clinicName ?? '—'}</td>
                    <td>{c.employeeName ?? '—'}</td>
                    <td>{c.arrived ? 'نعم' : 'لا'}</td>
                    <td style={{ color: c.planStarted ? 'var(--good)' : undefined }}>{c.planStarted ? `بدأ ${c.planStartedOn ?? ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'payroll' && pay && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>أيام العمل</th><th>المرتب المستحق</th><th>بدأوا {planWord}</th><th>بونص</th><th>الإجمالي</th><th>مرتب مدفوع</th><th>بونص مدفوع</th></tr></thead>
            <tbody>
              {pay.payroll.length === 0 && <tr><td colSpan={8} className="hint">لا يوجد مرتبات في هذا الشهر.</td></tr>}
              {pay.payroll.map((l) => (
                <tr key={l.employeeId}>
                  <td>{l.name}{l.needsData && <span className="hint" style={{ color: 'var(--warning)' }}> · بيانات ناقصة</span>}</td>
                  <td>{l.workDays}/{l.monthDays}</td>
                  <td dir="ltr">{money(l.salaryDue)}</td>
                  <td>{l.planStarted}</td>
                  <td dir="ltr">{money(l.caseBonus + l.extraBonus)}</td>
                  <td dir="ltr"><b>{money(l.total)}</b></td>
                  <td><input type="checkbox" checked={!!l.salaryPaidAt} disabled={!canManage} onChange={(e) => mark(l.employeeId, 'salaryPaid', e.target.checked)} aria-label={`مرتب ${l.name}`} /></td>
                  <td><input type="checkbox" checked={!!l.bonusPaidAt} disabled={!canManage} onChange={(e) => mark(l.employeeId, 'bonusPaid', e.target.checked)} aria-label={`بونص ${l.name}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'employees' && employees && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الموظف</th><th>المجموعة</th><th>الراتب</th><th>انضم</th><th>بونص الحالة</th><th>بدأوا هذا الشهر</th></tr></thead>
            <tbody>
              {employees.length === 0 && <tr><td colSpan={6} className="hint">لا يوجد موظفين.</td></tr>}
              {employees.map((e) => (
                <tr key={e.id} style={e.status === 'active' ? undefined : { opacity: 0.55 }}>
                  <td>{e.name}{e.needsData && <span className="hint" style={{ color: 'var(--warning)' }}> · بيانات ناقصة</span>}</td>
                  <td className="hint">{e.groupName ?? '—'}</td>
                  <td dir="ltr">{money(e.salary)}</td>
                  <td className="nowrap">{e.joinedOn ?? '—'}</td>
                  <td dir="ltr">{money(e.bonus)}</td>
                  <td>{e.planStartedThisMonth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { useDialogs, type DialogValues } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { useTerms } from '../shell/TermsProvider';

/** GET /clinic-revenue (backend features/finance/clinic-revenue.service.ts). */
interface CaseRow { id: number; caseName: string | null; phone: string | null; visitDay: string; planStartedOn: string; employeeName: string | null }
interface Line {
  doctorId: number; doctorName: string; dueOn: string; from: string; to: string; retainer: number; caseBonus: number; casesCount: number; bonus: number; total: number;
  projectedCases: number; projectedTotal: number; state: 'collected' | 'due' | 'open'; collectedAmount: number | null; note: string | null; daysLeft: number; cases: CaseRow[];
}
interface Terms { doctorId: number; doctorName: string; active: boolean; retainer: number; caseBonus: number; billingDay: number; joinedOn: string | null; stoppedOn: string | null; notes: string | null }
interface History { month: string; retainers: number; cases: number; bonuses: number; expected: number; projected: number; collected: number }
interface Data {
  month: string; months: string[];
  totals: { collections: number; retainers: number; bonuses: number; cases: number; expected: number; projected: number; collected: number; overdue: number; overdueCount: number };
  lines: Line[]; upcoming: Line[]; upcomingTotals: { expected: number; projected: number }; history: History[]; terms: Terms[];
  doctors: { doctorId: number; name: string; active: boolean }[];
}

const money = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('en-US')} ج.م`);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const dayLabel = (d: string | null) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}` : '—');
const STATE: Record<Line['state'], { label: string; cls: string }> = {
  collected: { label: 'تم التحصيل', cls: 'good' }, due: { label: 'مستحق ولم يُحصّل', cls: 'bad' }, open: { label: 'جارٍ التجميع', cls: 'muted' },
};
const isDay = (v: string) => !v.trim() || /^\d{4}-\d{2}-\d{2}$/.test(v.trim());

/**
 * «حسابات العيادات»: what each unit pays the company each month (a retainer plus a bonus for every case whose plan started),
 * which collections are due, collected or still gathering, the coming ones, six months of history, and each unit's deal.
 */
export function ClinicRevenueView({ canManage }: { canManage: boolean }) {
  const t = useTerms();
  const { openDialog, confirmDialog, dialog } = useDialogs();
  const { toast, toasts } = useToasts();
  const [month, setMonth] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [openCases, setOpenCases] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setError(''); setData(await apiRequest<Data>(`/clinic-revenue${month ? `?month=${month}` : ''}`)); } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر التحميل'); }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  async function collect(l: Line) {
    const values = await openDialog({
      title: `${l.doctorName} — تحصيل ${dayLabel(l.dueOn)}`,
      sub: `الاشتراك ${money(l.retainer)} + ${l.casesCount} ${t.case} × ${money(l.caseBonus)} = ${money(l.total)}. إن دفع مبلغًا مختلفًا فاكتبه.`,
      fields: [
        { name: 'amount', label: 'المبلغ المحصّل (ج.م)', kind: 'number', value: String(l.total), required: true },
        { name: 'note', label: 'ملاحظة', placeholder: 'مثال: تحويل فودافون كاش', maxLength: 300 },
      ],
      confirmLabel: 'تسجيل التحصيل',
      submit: async (v: DialogValues) => { await apiRequest('/clinic-revenue/collect', { method: 'PUT', body: { doctorId: l.doctorId, dueOn: l.dueOn, collected: true, amount: Number(v.amount), note: v.note } }); },
    });
    if (values) { toast('سُجّل التحصيل', 'good'); void load(); }
  }
  async function uncollect(l: Line) {
    if (!(await confirmDialog(`إلغاء علامة التحصيل عن ${l.doctorName} (${dayLabel(l.dueOn)})؟`))) return;
    try { await apiRequest('/clinic-revenue/collect', { method: 'PUT', body: { doctorId: l.doctorId, dueOn: l.dueOn, collected: false } }); void load(); } catch (e) { toast(e instanceof Error ? e.message : 'تعذّر الإلغاء', 'bad'); }
  }
  async function editTerms(existing: Terms | null) {
    if (!data) return;
    if (!existing && data.doctors.length === 0) { toast(`كل ${t.units} لها اتفاق بالفعل`, 'bad'); return; }
    const values = await openDialog({
      title: existing ? `اتفاق ${existing.doctorName}` : `إضافة ${t.unit} إلى الحسابات`,
      sub: 'تغيير الاشتراك أو المكافأة يُطبَّق على كل التحصيلات التي لم تُعلَّم بعد، حتى السابقة منها.',
      fields: [
        ...(existing ? [] : [{ name: 'doctorId', label: t.unit, type: 'select' as const, required: true, options: data.doctors.map((d) => ({ value: String(d.doctorId), label: d.name + (d.active ? '' : ' (موقوف)') })) }]),
        { name: 'retainer', label: 'الاشتراك الشهري الثابت (ج.م)', kind: 'number', required: true, value: existing ? String(existing.retainer) : '' },
        { name: 'caseBonus', label: `مكافأة كل ${t.case} بدأت ${t.plan} (ج.م)`, kind: 'number', required: true, value: existing ? String(existing.caseBonus) : '' },
        { name: 'billingDay', label: 'يوم التحصيل في الشهر (1–31)', kind: 'number', required: true, value: existing ? String(existing.billingDay) : '', check: (v) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 31 ? null : 'يوم من 1 إلى 31') },
        { name: 'joinedOn', label: 'بداية الاتفاق', placeholder: 'YYYY-MM-DD', value: existing?.joinedOn ?? '', hint: 'يبدأ الاشتراك من أول يوم تحصيل بعده، ولا تُحسب الحالات قبله.', check: (v) => (isDay(v) ? null : 'اكتب التاريخ بالشكل 2026-11-10') },
        { name: 'stoppedOn', label: 'تاريخ الإيقاف (إن توقف)', placeholder: 'YYYY-MM-DD', value: existing?.stoppedOn ?? '', hint: 'بعده يكون آخر تحصيل مكافآت الحالات فقط.', check: (v) => (isDay(v) ? null : 'اكتب التاريخ بالشكل 2026-11-10') },
        { name: 'notes', label: 'ملاحظات', type: 'textarea', value: existing?.notes ?? '', maxLength: 500 },
      ],
      confirmLabel: 'حفظ',
      submit: async (v: DialogValues) => {
        const id = existing ? existing.doctorId : Number(v.doctorId);
        await apiRequest(`/clinic-revenue/terms/${id}`, { method: 'PUT', body: { retainer: v.retainer, caseBonus: v.caseBonus, billingDay: Number(v.billingDay), joinedOn: v.joinedOn, stoppedOn: v.stoppedOn, notes: v.notes } });
      },
    });
    if (values) { toast('حُفظ الاتفاق', 'good'); void load(); }
  }

  const tot = data?.totals;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-head">
        <div>
          <h1>حسابات {t.places}</h1>
          <p className="sub">ما تستحقه الشركة من كل {t.unit}: اشتراك شهري ثابت، ومكافأة عن كل {t.case} بدأت {t.plan}، في يوم التحصيل المتفق عليه.</p>
        </div>
        <div className="actions">
          {data && (
            <Select value={data.month} onChange={(e) => setMonth(e.target.value)} aria-label="الشهر">
              {data.months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </Select>
          )}
          {canManage && <button type="button" className="primary" onClick={() => editTerms(null)}>+ {t.unit}</button>}
        </div>
      </div>
      {error && <p className="hint" role="alert">{error}</p>}

      {data && tot && (
        <>
          <div className="tiles">
            <div className="tile"><div className="label">الاشتراكات الثابتة ({tot.collections} {t.unit})</div><div className="value cr-money">{money(tot.retainers)}</div></div>
            <div className="tile"><div className="label">مكافآت {t.cases} ({tot.cases})</div><div className="value cr-money">{money(tot.bonuses)}</div></div>
            <div className="tile"><div className="label">إجمالي {monthLabel(data.month)} حتى اليوم</div><div className="value cr-money">{money(tot.expected)}</div></div>
            <div className="tile"><div className="label">المتوقع بنهاية الفترة</div><div className="value cr-money">{money(tot.projected)}</div></div>
            <div className="tile"><div className="label">تم تحصيله</div><div className="value cr-money" style={{ color: 'var(--good)' }}>{money(tot.collected)}</div></div>
            <div className="tile"><div className="label">مستحق ولم يُحصّل</div><div className="value cr-money" style={{ color: tot.overdue > 0 ? 'var(--critical)' : undefined }}>{money(tot.overdue)}</div></div>
          </div>
          {tot.overdueCount > 0 && <p className="ops-msg bad" role="status">{tot.overdueCount === 1 ? `${t.unit} واحد حلّ يوم تحصيله ولم يُسجَّل الدفع` : `${tot.overdueCount} من ${t.units} حلّ يوم تحصيلهم ولم يُسجَّل الدفع`} — {money(tot.overdue)}.</p>}

          <section className="card ops-card">
            <h3>تحصيلات {monthLabel(data.month)}</h3>
            <div className="table-wrap">
              <table className="ops-table">
                <thead><tr><th>{t.unit}</th><th>يوم التحصيل</th><th>الفترة</th><th>الاشتراك</th><th>{t.cases}</th><th>المكافآت</th><th>الإجمالي</th><th>الحالة</th></tr></thead>
                <tbody>
                  {data.lines.length === 0 && <tr><td colSpan={8} className="hint">لا توجد تحصيلات في هذا الشهر. أضف {t.units} واتفاقهم من «+ {t.unit}».</td></tr>}
                  {data.lines.map((l) => {
                    const key = `${l.doctorId}|${l.dueOn}`;
                    const s = STATE[l.state];
                    return (
                      <Fragment key={key}>
                        <tr>
                          <td>{l.doctorName}</td>
                          <td className="nowrap">{dayLabel(l.dueOn)}</td>
                          <td className="nowrap hint">{dayLabel(l.from)} ← {dayLabel(l.to)}</td>
                          <td className="nowrap">{money(l.retainer)}</td>
                          <td>{l.casesCount ? <button type="button" className="link-btn" aria-expanded={openCases === key} onClick={() => setOpenCases(openCases === key ? null : key)}>{l.casesCount} {t.case}</button> : 0}</td>
                          <td className="nowrap">{money(l.bonus)}{l.casesCount > 0 && <div className="hint">{l.casesCount} × {money(l.caseBonus)}</div>}</td>
                          <td className="nowrap"><b>{money(l.state === 'collected' ? l.collectedAmount : l.total)}</b>
                            {l.state === 'open' && l.projectedTotal !== l.total && <div className="hint">بالمعدل نفسه: {money(l.projectedTotal)}</div>}
                            {l.state === 'collected' && l.collectedAmount !== l.total && <div className="hint">بالحالات الحالية: {money(l.total)}</div>}
                          </td>
                          <td className="nowrap">
                            <span className={`pill ${s.cls}`}>{s.label}</span>
                            {l.note && <div className="hint">{l.note}</div>}
                            {canManage && (l.state === 'collected'
                              ? <div><button type="button" className="cr-btn" onClick={() => uncollect(l)}>إلغاء العلامة</button></div>
                              : <div><button type="button" className={`cr-btn${l.state === 'due' ? ' primary' : ''}`} onClick={() => collect(l)}>تسجيل التحصيل</button></div>)}
                          </td>
                        </tr>
                        {openCases === key && (
                          <tr className="cr-cases"><td colSpan={8}>
                            <ol>{l.cases.map((c) => <li key={c.id}>{c.caseName || 'بدون اسم'} — <span dir="ltr">{c.phone || '—'}</span> — {t.visit} {c.visitDay} — بدأت {c.planStartedOn}{c.employeeName ? ` — ${c.employeeName}` : ''}</li>)}</ol>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card ops-card">
            <h3>التحصيلات القادمة</h3>
            <p className="hint">حتى اليوم: {money(data.upcomingTotals.expected)} · المتوقع بالمعدل نفسه: {money(data.upcomingTotals.projected)}</p>
            <div className="table-wrap">
              <table className="ops-table">
                <thead><tr><th>{t.unit}</th><th>يوم التحصيل</th><th>المتبقي</th><th>الاشتراك</th><th>{t.cases}</th><th>حتى اليوم</th><th>المتوقع</th></tr></thead>
                <tbody>
                  {data.upcoming.length === 0 && <tr><td colSpan={7} className="hint">لا توجد تحصيلات قادمة.</td></tr>}
                  {data.upcoming.map((l) => (
                    <tr key={`${l.doctorId}|${l.dueOn}`}>
                      <td>{l.doctorName}</td><td className="nowrap">{dayLabel(l.dueOn)}</td>
                      <td className="nowrap">{l.daysLeft === 0 ? 'اليوم' : l.daysLeft === 1 ? 'غدًا' : `${l.daysLeft} يومًا`}</td>
                      <td className="nowrap">{money(l.retainer)}</td>
                      <td>{l.casesCount}{l.projectedCases !== l.casesCount && <div className="hint">بالمعدل: {l.projectedCases}</div>}</td>
                      <td className="nowrap">{money(l.total)}</td><td className="nowrap"><b>{money(l.projectedTotal)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card ops-card">
            <h3>آخر 6 أشهر</h3>
            <div className="table-wrap">
              <table className="ops-table">
                <thead><tr><th>الشهر</th><th>الاشتراكات</th><th>{t.cases}</th><th>المكافآت</th><th>المستحق</th><th>المحصّل</th></tr></thead>
                <tbody>
                  {[...data.history].reverse().map((r) => (
                    <tr key={r.month}>
                      <td>{monthLabel(r.month)}</td><td className="nowrap">{money(r.retainers)}</td><td>{r.cases}</td><td className="nowrap">{money(r.bonuses)}</td>
                      <td className="nowrap"><b>{money(r.expected)}</b>{r.projected !== r.expected && <div className="hint">المتوقع: {money(r.projected)}</div>}</td>
                      <td className="nowrap">{money(r.collected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card ops-card">
            <h3>اتفاقات {t.units}</h3>
            <div className="table-wrap">
              <table className="ops-table">
                <thead><tr><th>{t.unit}</th><th>الاشتراك الشهري</th><th>مكافأة {t.case}</th><th>يوم التحصيل</th><th>البداية</th><th>الإيقاف</th><th>ملاحظات</th><th /></tr></thead>
                <tbody>
                  {data.terms.length === 0 && <tr><td colSpan={8} className="hint">لا توجد اتفاقات بعد. اضغط «+ {t.unit}».</td></tr>}
                  {data.terms.map((x) => (
                    <tr key={x.doctorId}>
                      <td>{x.doctorName}{!x.active && <span className="pill muted" style={{ marginInlineStart: 6 }}>موقوف</span>}</td>
                      <td className="nowrap">{money(x.retainer)}</td><td className="nowrap">{money(x.caseBonus)}</td><td>يوم {x.billingDay}</td>
                      <td className="nowrap">{x.joinedOn ?? '—'}</td>
                      <td className="nowrap">{x.stoppedOn ? <span style={{ color: 'var(--critical)' }}>{x.stoppedOn}</span> : '—'}</td>
                      <td style={{ whiteSpace: 'normal', maxWidth: 240 }}>{x.notes ?? ''}</td>
                      <td>{canManage && <button type="button" onClick={() => editTerms(x)}>تعديل</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {dialog}
      {toasts}
    </div>
  );
}

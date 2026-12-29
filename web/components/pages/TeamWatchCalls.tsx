'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { statusLabel } from '../../lib/leads';
import { SEARCH_DELAY_MS, SEARCH_DELAY_TEXT } from '../../lib/search';
import { withAl } from '../../lib/terms';
import { useTerms } from '../shell/TermsProvider';
import { Select } from '../ui/Select';
import { cairo, wallText } from './ClinicBoard';

/** GET /team-watch/calls (backend features/reports/team-calls.service.ts). */
type LimitState = 'done' | 'left' | 'answered' | 'closed_early';
type Tally = { rings: number; leads: number } & Record<LimitState, number>;
interface CallRow {
  repId: string; repName: string; leadId: number; leadName: string; phone: string | null; version: number; status: string; statusLabel: string | null;
  doctorName: string | null; campaignName: string | null; holderId: string | null; holderName: string | null;
  rings: number; lastAt: string; attempts: number; state: LimitState;
}
interface Data {
  from: string; to: string; maxAttempts: number; reps: ({ repId: string; name: string } & Tally)[]; total: Tally;
  rows: CallRow[]; count: number; page: number; pages: number; limit: number;
}

const PAGE_SIZES = [25, 50, 100, 200];
const STATES: Record<LimitState, string> = { done: 'اكتمل الحد', left: 'لم يكتمل الحد', answered: 'رد قبل اكتمال الحد', closed_early: 'أُغلق قبل اكتمال الحد' };
const STATE_KEYS = Object.keys(STATES) as LimitState[];
const TONE: Record<LimitState, string> = { done: 'bad', left: 'warn', answered: 'good', closed_early: 'muted' };

/** Whether the lead's calls are used up, in words: «اكتمل الحد», how many were made past it, or how many are left. */
export function limitText(r: Pick<CallRow, 'state' | 'attempts'>, max: number): string {
  const over = r.attempts - max;
  if (r.state === 'done') return over > 0 ? `${STATES.done} (+${over})` : STATES.done;
  return r.state === 'left' ? `المتبقي ${max - r.attempts}` : STATES[r.state];
}

/**
 * الرنّات on the team watch: per rep, how many times they rang and on how many leads, then lead by lead how many times
 * each was rung in the period and whether its calls are used up. The filters, the search and the page go to the server.
 */
export function TeamWatchCalls({ from, to, doctorId }: { from: string; to: string; doctorId: string }) {
  const t = useTerms();
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rep, setRep] = useState('');
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  // the words the rows on screen were searched with: `search` catches up with it a second after the typing stops
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true); setError('');
    const qs = new URLSearchParams({ from, to, page: String(page), limit: String(limit) });
    if (doctorId) qs.set('doctorId', doctorId);
    if (rep) qs.set('repId', rep);
    if (state) qs.set('state', state);
    if (query.trim()) qs.set('q', query.trim());
    try {
      const d = await apiRequest<Data>(`/team-watch/calls?${qs}`);
      if (mine === seq.current) setData(d);
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : 'تعذّر التحميل');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [from, to, doctorId, rep, state, query, page, limit]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => { setPage(1); setQuery(search); }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, query]);
  // another period or unit is another list: back to its first page
  useEffect(() => { setPage(1); }, [from, to, doctorId]);

  const pick = (id: string) => { setPage(1); setRep(rep === id ? '' : id); };
  const max = data?.maxAttempts ?? 0;
  const reps = data?.reps ?? [];
  const filtered = !!(rep || state || query.trim() || search.trim());
  const tally = (r: Tally) => (
    <>
      <td><b>{r.rings}</b></td><td>{r.leads}</td>
      {STATE_KEYS.map((k) => <td key={k}><span className="tw-num">{r[k] || '·'}</span></td>)}
    </>
  );

  return (
    <>
      {error && <p className="hint" role="alert">{error}</p>}
      {!data && !error && <p className="hint">جارٍ التحميل…</p>}
      {data && (data.from !== from || data.to !== to) && !loading && <p className="hint tw-note">قُصّرت الفترة إلى {data.from} ← {data.to}.</p>}

      {data && (
        <section className="card ops-card" style={{ opacity: loading ? 0.6 : 1 }}>
          <h3>رنّات كل موظف</h3>
          <p className="hint">الحد المتاح لكل {t.lead}: {max} محاولات حسب سياسة المكالمات. اضغط على الاسم لعرض من اتصل بهم فقط.</p>
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>الموظف</th><th>الرنّات في الفترة</th><th>{t.leads}</th>{STATE_KEYS.map((k) => <th key={k}>{STATES[k]}</th>)}</tr></thead>
              <tbody>
                {reps.length === 0 && <tr><td colSpan={STATE_KEYS.length + 3} className="hint">لم يتصل أحد بأي {t.lead} في هذه الفترة.</td></tr>}
                {reps.map((r) => (
                  <tr key={r.repId} className={rep === r.repId ? 'tw-picked' : undefined}>
                    <td><button type="button" className="link-btn" aria-pressed={rep === r.repId} onClick={() => pick(r.repId)}>{r.name}</button></td>
                    {tally(r)}
                  </tr>
                ))}
                {reps.length > 1 && <tr className="tw-total"><td><b>الإجمالي</b></td>{tally(data.total)}</tr>}
              </tbody>
            </table>
          </div>
          {reps.length > 1 && <p className="hint">من اتصل به أكثر من موظف يُحسب مرة واحدة في الإجمالي.</p>}
        </section>
      )}

      {data && (
        <section className="card ops-card">
          <div className="ops-head">
            <h3>على من اتصلوا ({data.count})</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input type="search" placeholder="ابحث بالاسم أو الرقم" aria-label="بحث بالاسم أو الرقم" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 200, minWidth: 0 }} />
              <Select value={rep} onChange={(e) => { setPage(1); setRep(e.target.value); }} aria-label="الموظف">
                <option value="">كل الموظفين</option>
                {rep && !reps.some((r) => r.repId === rep) && <option value={rep}>لا رنّات له في الفترة</option>}
                {reps.map((r) => <option key={r.repId} value={r.repId}>{r.name}</option>)}
              </Select>
              <Select value={state} onChange={(e) => { setPage(1); setState(e.target.value); }} aria-label="الحد المتاح">
                <option value="">كل الحالات</option>
                {STATE_KEYS.map((k) => <option key={k} value={k}>{STATES[k]}</option>)}
              </Select>
              {filtered && <button type="button" className="link-btn" onClick={() => { setRep(''); setState(''); setSearch(''); setQuery(''); setPage(1); }}>مسح الفلاتر</button>}
            </div>
          </div>
          <p className="hint" aria-live="polite">
            {search !== query ? `سيبدأ البحث بعد ${SEARCH_DELAY_TEXT} من آخر حرف…` : loading ? 'جارٍ التحميل…' : `«كل المحاولات» تشمل محاولات جميع الموظفين على ${withAl(t.lead)} منذ بدء متابعته، وهي التي تُقارن بالحد.`}
          </p>
          {data.rows.length === 0 ? <p className="hint">لا توجد نتائج.</p> : (
            <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
              <table className="ops-table">
                <thead><tr><th>{t.client}</th><th>الموظف</th><th>رنّاته في الفترة</th><th>آخر رنّة</th><th>كل المحاولات</th><th>الحد المتاح</th><th>الحالة</th><th>{t.unit}</th></tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={`${r.repId}-${r.leadId}`}>
                      <td>
                        <Link href={`/leads/${r.leadId}`}>{r.leadName || 'بدون اسم'}</Link>
                        {r.version > 1 && <> <span className="lead-version">v{r.version}</span></>}
                        <div className="hint" dir="ltr" style={{ textAlign: 'end' }}>{r.phone ?? ''}</div>
                      </td>
                      <td>{r.repName}{r.holderId && r.holderId !== r.repId && <div className="hint">الآن مع {r.holderName ?? '—'}</div>}</td>
                      <td><b className="tw-num">{r.rings}</b></td>
                      <td>{wallText(cairo(r.lastAt))}</td>
                      <td className="tw-num">{r.attempts} من {max}</td>
                      <td><span className={`pill ${TONE[r.state]}`}>{limitText(r, max)}</span></td>
                      <td>{r.statusLabel ?? statusLabel(r.status, t)}</td>
                      <td>{r.doctorName ?? '—'}{r.campaignName && <div className="hint">{r.campaignName}</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.count > 0 && (
            <div className="pager">
              <span>{(data.page - 1) * data.limit + 1}–{(data.page - 1) * data.limit + data.rows.length} من {data.count}</span>
              <Select value={String(limit)} onChange={(e) => { setPage(1); setLimit(Number(e.target.value)); }} aria-label="عدد الصفوف في الصفحة">
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} في الصفحة</option>)}
              </Select>
              <span className="spacer" />
              <button type="button" disabled={loading || data.page <= 1} onClick={() => setPage(data.page - 1)}>→ السابق</button>
              <span>صفحة {data.page} من {data.pages}</span>
              <button type="button" disabled={loading || data.page >= data.pages} onClick={() => setPage(data.page + 1)}>التالي ←</button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

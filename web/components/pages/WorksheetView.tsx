'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downloadFile } from '../../lib/download';
import { ApiError, apiRequest } from '../../lib/http';
import { withAl, withoutAl, type Terms } from '../../lib/terms';
import type { Campaign, Doctor } from '../../lib/types';
import {
  EMPTY_WORKSHEET_FILTERS,
  STATUS_TONE,
  WORKSHEET_STATUSES,
  worksheetQuery,
  type WorksheetData,
  type WorksheetFilters,
  type WorksheetRow,
  type WorksheetStatus,
} from '../../lib/worksheet';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { runLeadBulk, type LeadBulkKind } from './lead-bulk';
import type { Rep } from './LeadForm';
import { Select } from '../ui/Select';
import { CopyPhone } from '../ui/CopyPhone';

const PAGE_SIZE = 50;
/** The search goes to the server only after the typing has stopped this long; each new key starts the wait again. */
const SEARCH_DELAY_MS = 5000;

/**
 * متابعة العملاء (the original's #/worksheet) on /api/worksheet: the tracking sheet reps used to fill in by hand,
 * every column derived by the API. The filters and the search words go to the API, which sends the sheet in pages of up
 * to 10,000 rows; the status chips and the 50-row paging run over the page that is here. The search is sent five
 * seconds after the last key, so typing a name is one request, not one per letter.
 */
export function WorksheetView({
  terms: t,
  initial,
  initialError,
  doctors,
  reps,
  canManage,
}: {
  terms: Terms;
  initial: WorksheetData | null;
  initialError: string | null;
  doctors: Doctor[];
  reps: Rep[];
  canManage: boolean;
}) {
  const [filters, setFilters] = useState<WorksheetFilters>(EMPTY_WORKSHEET_FILTERS);
  const [rows, setRows] = useState<WorksheetRow[]>(initial?.rows ?? []);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [search, setSearch] = useState('');
  // the words the rows on screen were searched with: `search` catches up with it five seconds after the typing stops
  const [query, setQuery] = useState('');
  const [serverPage, setServerPage] = useState(1);
  const [meta, setMeta] = useState({ total: initial?.total ?? initial?.rows.length ?? 0, pages: initial?.pages ?? 1, limit: initial?.limit ?? 0 });
  const [status, setStatus] = useState<WorksheetStatus | ''>('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [exporting, setExporting] = useState(false);
  const first = useRef(true);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, promptDialog, dialog } = useDialogs();

  const load = useCallback(async (f: WorksheetFilters, q: string, sp: number) => {
    setLoading(true);
    try {
      const data = await apiRequest<WorksheetData>(`/worksheet${worksheetQuery(f, { q, page: sp })}`);
      setRows(data.rows);
      setMeta({ total: data.total, pages: data.pages, limit: data.limit });
      setError(null);
    } catch (e) {
      // the connection: the table says so where the rows would be
      setRows([]);
      setError(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      setSelected(new Set());
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPage(1);
    load(filters, query, serverPage);
  }, [filters, query, serverPage, load]);

  // debounce: every key restarts the five seconds; only the words standing when they run out are searched
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      setServerPage(1);
      setQuery(search);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!filters.doctor_id) return setCampaigns([]);
    apiRequest<Campaign[]>(`/doctors/${filters.doctor_id}/campaigns`).then(setCampaigns).catch(() => setCampaigns([]));
  }, [filters.doctor_id]);

  const setFilter = (k: keyof WorksheetFilters, v: string) => {
    setServerPage(1);
    setFilters((f) => ({ ...f, [k]: v, ...(k === 'doctor_id' && { campaign_id: '' }) }));
  };

  // the server has already searched: the rows here are the ones that matched
  const searched = rows;
  const counts = useMemo(() => {
    const c: Partial<Record<WorksheetStatus, number>> = {};
    for (const r of searched) c[r.statusKey] = (c[r.statusKey] ?? 0) + 1;
    return c;
  }, [searched]);
  const shown = useMemo(() => (status ? searched.filter((r) => r.statusKey === status) : searched), [searched, status]);
  const labelOf = useMemo(() => {
    const m: Partial<Record<WorksheetStatus, string>> = {};
    for (const r of rows) m[r.statusKey] ??= r.status;
    return m;
  }, [rows]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const booked = shown.filter((r) => r.booked === 'نعم').length;
  const uncalled = shown.filter((r) => r.called === 'لا').length;
  const narrowed = !!(query.trim() || status);
  const firstOfServerPage = (serverPage - 1) * meta.limit;
  const filtered = !!(filters.doctor_id || filters.owner || narrowed);

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const allVisible = visible.length > 0 && visible.every((r) => selected.has(r.leadId));

  async function copyPhones() {
    const picked = rows.filter((r) => selected.has(r.leadId));
    const text = picked.map((r) => r.phone).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast(`نُسخ ${picked.length} رقمًا`, 'good');
    } catch {
      // no clipboard (an http page, or a refused permission): show them to copy by hand
      await openDialog({ title: 'انسخ الأرقام', fields: [{ name: 'text', label: `${picked.length} رقم`, type: 'textarea', value: text }], confirmLabel: 'تم', cancelLabel: 'إغلاق' });
    }
  }

  async function bulk(kind: LeadBulkKind) {
    if (await runLeadBulk(kind, [...selected], { terms: t, reps, confirmDialog, promptDialog, toast })) load(filters, query, serverPage);
  }

  async function exportExcel() {
    setExporting(true);
    try {
      await downloadFile(`/worksheet/export${worksheetQuery(filters)}`, 'worksheet.xlsx');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'لا يوجد اتصال بالخادم، حاول مرة أخرى', 'bad');
    } finally {
      setExporting(false);
    }
  }

  const dash = (v: string) => v || '—';

  return (
    <section className="worksheet">
      <div className="toolbar leads-head">
        <h3 style={{ margin: 0 }}>متابعة {t.clients}</h3>
        <div className="toolbar leads-tools">
          <label htmlFor="worksheet-search" className="sr-only">
            بحث في متابعة {t.clients}
          </label>
          <input
            type="search"
            id="worksheet-search"
            placeholder="ابحث بالاسم أو الرقم أو أي كلمة"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" id="worksheet-export-btn" onClick={exportExcel} disabled={exporting || !rows.length}>
            {exporting ? 'جاري التحضير…' : '⭳ تصدير Excel'}
          </button>
        </div>
      </div>
      <p className="hint">
        تُحسب الأعمدة تلقائيًا من مكالمات التطبيق و{withoutAl(t.bookings)}. يُخرج التصدير كل النتائج حسب الفلاتر.
      </p>

      <div className="toolbar leads-filters">
        <label className="sr-only" htmlFor="ws-doctor">
          {t.unit}
        </label>
        <Select id="ws-doctor" value={filters.doctor_id} onChange={(e) => setFilter('doctor_id', e.target.value)}>
          <option value="">كل {t.units}</option>
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        {filters.doctor_id && (
          <>
            <label className="sr-only" htmlFor="ws-campaign">
              {t.campaign}
            </label>
            <Select id="ws-campaign" value={filters.campaign_id} onChange={(e) => setFilter('campaign_id', e.target.value)}>
              <option value="">كل {t.campaigns}</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </>
        )}
        {reps.length > 0 && (
          <>
            <label className="sr-only" htmlFor="ws-owner">
              {t.rep}
            </label>
            <Select id="ws-owner" value={filters.owner} onChange={(e) => setFilter('owner', e.target.value)}>
              <option value="">كل {t.reps}</option>
              <option value="none">في {t.pool} (مع أحد الموظفين)</option>
              {reps.map((r) => (
                <option key={r.user_id} value={r.user_id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </>
        )}
        {filtered && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setSearch('');
              setQuery('');
              setStatus('');
              setPage(1);
              setServerPage(1);
              setFilters(EMPTY_WORKSHEET_FILTERS);
            }}
          >
            احذف الفلاتر
          </button>
        )}
      </div>

      {rows.length > 0 && (
        <div className="section-tabs leads-status" role="tablist" aria-label="الحالة">
          <button type="button" role="tab" aria-selected={!status} onClick={() => (setStatus(''), setPage(1))}>
            الكل <span className="tab-count">{searched.length}</span>
          </button>
          {WORKSHEET_STATUSES.filter((s) => counts[s] || status === s).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} onClick={() => (setStatus(s), setPage(1))}>
              {labelOf[s] ?? s} <span className="tab-count">{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      {!error && (
        <p className="ws-note" aria-live="polite">
          {meta.pages > 1
            ? `${shown.length} ${t.client} في هذه الدفعة (من ${meta.total})`
            : narrowed
              ? `${shown.length} من ${meta.total} ${t.client}`
              : `${shown.length} ${t.client}`} — {booked} {booked === 1 ? 'لديه' : 'لديهم'} {t.booking}، {uncalled} لم يتصل بهم أحد بعد.
        </p>
      )}

      {selected.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="إجراءات على المتحدد">
          <span className="count">{selected.size} متحدد</span>
          <button type="button" onClick={copyPhones}>
            نسخ أرقام الهاتفات
          </button>
          {canManage && (
            <>
              <button type="button" onClick={() => bulk('close')}>
                إغلاق (لا يرد)
              </button>
              <button type="button" onClick={() => bulk('assign')} disabled={!reps.length}>
                نقل لـ{t.rep}…
              </button>
              <button type="button" className="danger" onClick={() => bulk('delete')}>
                حذف
              </button>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="link-btn" onClick={() => setSelected(new Set())}>
            إلغاء التحديد
          </button>
        </div>
      )}

      <div className="table-wrap" aria-busy={loading}>
        <table id="worksheet-table" className={loading ? 'is-loading' : undefined}>
          <thead>
            <tr>
              <th className="ws-name">
                <label className="ws-pick">
                  <input
                    type="checkbox"
                    aria-label="تحديد كل الصفحة"
                    checked={allVisible}
                    disabled={!visible.length}
                    onChange={(e) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        for (const r of visible) e.target.checked ? n.add(r.leadId) : n.delete(r.leadId);
                        return n;
                      })
                    }
                  />
                  الاسم
                </label>
              </th>
              <th>واتساب</th>
              <th>الهاتف</th>
              <th>المصدر</th>
              <th>{withAl(t.service)}</th>
              <th>هل تم الاتصال؟</th>
              <th>رد؟</th>
              <th>محاولة ١</th>
              <th>محاولة ٢</th>
              <th>محاولة ٣</th>
              <th>محاولة ٤</th>
              <th>واتساب</th>
              <th>آخر اتصال</th>
              <th>اتجاه آخر مكالمة</th>
              <th>مدة آخر مكالمة</th>
              <th>الاهتمام</th>
              <th>{t.booking}؟</th>
              <th>تاريخ الموعد</th>
              <th>وقت الموعد</th>
              <th>اسم الحالة</th>
              <th>ملاحظات {withAl(t.booking)}</th>
              <th>ملاحظات</th>
              <th>الحالة</th>
              <th>مين اتصل</th>
            </tr>
          </thead>
          <tbody id="worksheet-tbody">
            {visible.length === 0 ? (
              <tr>
                <td colSpan={24} className="empty-row">
                  {error ??
                    (narrowed
                      ? `لا يوجد ${t.client} يطابق هذا البحث في النطاق المختار`
                      : filtered
                        ? `لا يوجد ${withoutAl(t.clients)} بهذه الفلاتر`
                        : `لا يوجد ${withoutAl(t.clients)} بعد. سيظهرون هنا فور إضافتهم أو رفعهم من جدول.`)}
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr key={r.leadId} className={selected.has(r.leadId) ? 'selected' : undefined}>
                  <td className="ws-name">
                    <label className="ws-pick">
                      <input type="checkbox" aria-label={`تحديد ${r.name}`} checked={selected.has(r.leadId)} onChange={(e) => toggle(r.leadId, e.target.checked)} />
                      <span>{r.name}</span>
                    </label>
                    {r.rep && <div className="cell-sub">مع {r.rep}</div>}
                  </td>
                  <td><CopyPhone phone={r.whatsappPhone} /></td>
                  <td><CopyPhone phone={r.phone} /></td>
                  <td>{dash(r.source)}</td>
                  <td>{dash(r.service)}</td>
                  <td>{r.called}</td>
                  <td>{dash(r.answered)}</td>
                  {[0, 1, 2, 3].map((i) => (
                    <td key={i} className="ws-attempt">
                      {r.attempts[i] ?? ''}
                    </td>
                  ))}
                  <td>{r.whatsappContacted}</td>
                  <td>{dash(r.lastContact)}</td>
                  <td>{dash(r.lastCallDirection)}</td>
                  <td>{dash(r.lastCallDuration)}</td>
                  <td>{dash(r.interest)}</td>
                  <td>{dash(r.booked)}</td>
                  <td>{dash(r.appointmentDate)}</td>
                  <td>{dash(r.appointmentTime)}</td>
                  <td>{dash(r.caseName)}</td>
                  <td>{dash(r.bookingNotes)}</td>
                  <td className="ws-notes">{dash(r.notes)}</td>
                  <td>{STATUS_TONE[r.statusKey] ? <span className={`badge ${STATUS_TONE[r.statusKey]}`}>{r.status}</span> : r.status}</td>
                  <td>{dash(r.calledBy)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {shown.length > PAGE_SIZE && (
        <div className="pager">
          <span>
            {(current - 1) * PAGE_SIZE + 1}–{(current - 1) * PAGE_SIZE + visible.length} من {shown.length}
          </span>
          <span className="spacer" />
          <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>
            → السابق
          </button>
          <span>
            صفحة {current} من {pages}
          </span>
          <button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)}>
            التالي ←
          </button>
        </div>
      )}
      {meta.pages > 1 && (
        <div className="pager">
          <span>
            {t.clients} {firstOfServerPage + 1}–{firstOfServerPage + rows.length} من {meta.total}
          </span>
          <span className="spacer" />
          <button type="button" disabled={loading || serverPage <= 1} onClick={() => setServerPage(serverPage - 1)}>
            → الدفعة السابقة
          </button>
          <span>
            دفعة {serverPage} من {meta.pages}
          </span>
          <button type="button" disabled={loading || serverPage >= meta.pages} onClick={() => setServerPage(serverPage + 1)}>
            الدفعة التالية ←
          </button>
        </div>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

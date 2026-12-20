'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDate } from '../../lib/billing';
import { downloadFile } from '../../lib/download';
import { ApiError, apiRequest } from '../../lib/http';
import {
  EMPTY_FILTERS,
  eventText,
  LEAD_STATUSES,
  ARCHIVED,
  leadQuery,
  PAGE_SIZE,
  SOURCE_LABEL,
  repeatWarning,
  STATUS_COLOR,
  statusLabel,
  type LeadCounts,
  type LeadEvent,
  type LeadFilters,
  type LeadPage,
  type LeadRow,
} from '../../lib/leads';
import { withAl, withoutAl, type Terms } from '../../lib/terms';
import type { Campaign, Doctor, Service } from '../../lib/types';
import { ModalShell } from '../ui/ModalShell';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { runLeadBulk, type LeadBulkKind } from './lead-bulk';
import { LeadForm, type Rep } from './LeadForm';
import { LeadStatusDialog } from './LeadStatusFields';
import type { LeadStatus as CompanyStatus } from '../../lib/campaigns';
import { Select } from '../ui/Select';
import { CopyPhone } from '../ui/CopyPhone';

/**
 * قائمة العملاء (the original's #/leads) on /api/leads: search by name or number, filters, status counts, a page of
 * 50, and per lead its history, a correction and deletion. Filtering and paging happen in the API, so the page
 * stays fast with any number of leads.
 */
export function LeadsView({
  terms: t,
  initialPage,
  initialCounts,
  doctors,
  reps,
  services,
  statuses,
  canManage,
}: {
  terms: Terms;
  initialPage: LeadPage;
  initialCounts: LeadCounts;
  doctors: Doctor[];
  reps: Rep[];
  services: Service[];
  /** The company's own lead statuses, for the status picked by hand. */
  statuses: CompanyStatus[];
  canManage: boolean;
}) {
  const [filters, setFilters] = useState<LeadFilters>(EMPTY_FILTERS);
  const [data, setData] = useState(initialPage);
  const [counts, setCounts] = useState(initialCounts);
  const [loading, setLoading] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [editing, setEditing] = useState<LeadRow | 'new' | null>(null);
  const [statusOf, setStatusOf] = useState<LeadRow | null>(null);
  const [history, setHistory] = useState<{ lead: LeadRow; events: LeadEvent[] | null } | null>(null);
  const [search, setSearch] = useState('');
  const first = useRef(true);
  const { toast, toasts } = useToasts();
  const { confirmDialog, promptDialog, dialog } = useDialogs();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async (f: LeadFilters) => {
    setLoading(true);
    try {
      const [page, c] = await Promise.all([
        apiRequest<LeadPage>(`/leads${leadQuery(f)}`),
        apiRequest<LeadCounts>(`/leads/counts${leadQuery(f, { withStatus: false, paged: false })}`),
      ]);
      setData(page);
      setCounts(c);
      setSelected(new Set()); // a selection belongs to the rows it was made on
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    load(filters);
  }, [filters, load]);

  // typing searches after a short pause, not on every key
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.q === search ? f : { ...f, q: search, page: 1 })), 300);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    if (!filters.doctor_id) return setCampaigns([]);
    apiRequest<Campaign[]>(`/doctors/${filters.doctor_id}/campaigns`).then(setCampaigns).catch(() => setCampaigns([]));
  }, [filters.doctor_id]);

  const setFilter = (k: keyof LeadFilters, v: string) => setFilters((f) => ({ ...f, [k]: v, ...(k === 'doctor_id' && { campaign_id: '' }), page: 1 }));
  const reload = () => load(filters);

  async function openHistory(lead: LeadRow) {
    setHistory({ lead, events: null });
    try {
      setHistory({ lead, events: await apiRequest<LeadEvent[]>(`/leads/${lead.id}/activity`) });
    } catch (e) {
      setHistory(null);
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function openById(id: number) {
    try {
      const lead = await apiRequest<LeadRow>(`/leads/${id}`);
      setEditing(lead);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function remove(lead: LeadRow) {
    const ok = await confirmDialog(`حذف ${lead.name}`, {
      sub: `${withAl(t.client)} يختفي من القوائم ويُنقل إلى «المحذوفين» بكل مكالماته و${withoutAl(t.bookings)}ه ومتابعاته، ولا يُمسح من النظام. يمكنك استرجاعه في أي وقت.`,
      confirmLabel: 'احذف',
    });
    if (!ok) return;
    try {
      await apiRequest(`/leads/${lead.id}`, { method: 'DELETE' });
      toast(`نُقل ${lead.name} إلى المحذوفين`, 'good');
      reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function restore(lead: LeadRow) {
    try {
      await apiRequest(`/leads/${lead.id}/restore`, { method: 'POST' });
      toast(`رجع ${lead.name} بحالته السابقة`, 'good');
      reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function bulk(kind: LeadBulkKind) {
    if (await runLeadBulk(kind, [...selected], { terms: t, reps, confirmDialog, promptDialog, toast })) reload();
  }

  /** The filtered list (all pages) as .xlsx, the original's "تصدير Excel". */
  async function exportExcel() {
    setExporting(true);
    try {
      await downloadFile(`/leads/export${leadQuery(filters, { paged: false })}`, 'leads.xlsx');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'لا يوجد اتصال بالخادم، حاول مرة أخرى', 'bad');
    } finally {
      setExporting(false);
    }
  }

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const allOnPage = data.leads.length > 0 && data.leads.every((l) => selected.has(l.id));

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const start = data.total ? data.offset + 1 : 0;
  const filtered = !!(filters.q || filters.source || filters.owner || filters.doctor_id || filters.status);

  return (
    <section className="leads">
      <div className="toolbar leads-head">
        <h3 style={{ margin: 0 }}>قائمة {t.clients}</h3>
        <div className="toolbar leads-tools">
          <label htmlFor="leads-search" className="sr-only">
            بحث في {t.clients}
          </label>
          <input type="search" id="leads-search" placeholder="ابحث بالاسم أو الرقم" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button type="button" onClick={exportExcel} disabled={exporting || data.total === 0}>
            {exporting ? 'جارٍ تجهيز الملف…' : '⭳ تصدير Excel'}
          </button>
          {canManage && (
            <button type="button" className="primary" onClick={() => setEditing('new')}>
              + {t.client} جديد
            </button>
          )}
        </div>
      </div>

      <div className="toolbar leads-filters">
        <label className="sr-only" htmlFor="leads-doctor">
          {t.unit}
        </label>
        <Select id="leads-doctor" value={filters.doctor_id} onChange={(e) => setFilter('doctor_id', e.target.value)}>
          <option value="">كل {t.units}</option>
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        {filters.doctor_id && (
          <>
            <label className="sr-only" htmlFor="leads-campaign">
              {t.campaign}
            </label>
            <Select id="leads-campaign" value={filters.campaign_id} onChange={(e) => setFilter('campaign_id', e.target.value)}>
              <option value="">كل {t.campaigns}</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </>
        )}
        <label className="sr-only" htmlFor="leads-owner">
          {t.rep}
        </label>
        <Select id="leads-owner" value={filters.owner} onChange={(e) => setFilter('owner', e.target.value)}>
          <option value="">كل {t.reps}</option>
          <option value="none">في {t.pool} (مع أحد الموظفين)</option>
          {reps.map((r) => (
            <option key={r.user_id} value={r.user_id}>
              {r.name}
            </option>
          ))}
        </Select>
        <label className="sr-only" htmlFor="leads-source">
          المصدر
        </label>
        <Select id="leads-source" value={filters.source} onChange={(e) => setFilter('source', e.target.value)} title={`من أين جه ${withAl(t.client)}`}>
          <option value="">كل المصادر</option>
          {Object.entries(SOURCE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        {filtered && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setSearch('');
              setFilters(EMPTY_FILTERS);
            }}
          >
            احذف الفلاتر
          </button>
        )}
      </div>

      <div className="section-tabs leads-status" role="tablist" aria-label="الحالة">
        <button type="button" role="tab" aria-selected={!filters.status} onClick={() => setFilter('status', '')}>
          الكل <span className="tab-count">{counts.total}</span>
        </button>
        {LEAD_STATUSES.filter((s) => counts.by_status[s] || filters.status === s).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={filters.status === s} onClick={() => setFilter('status', s)}>
            {statusLabel(s, t)} <span className="tab-count">{counts.by_status[s] ?? 0}</span>
          </button>
        ))}
        {/* the «deleted» leads: kept with their history, outside «الكل», and restorable from here */}
        {(counts.by_status.archived || filters.status === ARCHIVED) && (
          <button type="button" role="tab" aria-selected={filters.status === ARCHIVED} onClick={() => setFilter('status', ARCHIVED)}>
            المحذوفون <span className="tab-count">{counts.by_status.archived ?? 0}</span>
          </button>
        )}
      </div>
      {counts.unassigned_live > 0 && (
        <p className="hint">
          {counts.unassigned_live} {t.client} جديد أو لم يرد بعد، وهو في {t.pool} بانتظار من يسحبه.
        </p>
      )}

      {canManage && selected.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="إجراءات على المتحدد">
          <span className="count">{selected.size} متحدد</span>
          <button type="button" onClick={() => bulk('close')}>
            إغلاق (لا يرد)
          </button>
          <button type="button" onClick={() => bulk('assign')} disabled={!reps.length}>
            نقل لـ{t.rep}…
          </button>
          <button type="button" className="danger" onClick={() => bulk('delete')}>
            حذف
          </button>
          <span className="spacer" />
          <button type="button" className="link-btn" onClick={() => setSelected(new Set())}>
            إلغاء التحديد
          </button>
        </div>
      )}

      <div className="table-wrap" aria-busy={loading}>
        <table id="leads-table" className={loading ? 'is-loading' : undefined}>
          <thead>
            <tr>
              {canManage && (
                <th className="sel-cell">
                  <input
                    type="checkbox"
                    aria-label="تحديد كل الصفحة"
                    checked={allOnPage}
                    onChange={(e) => setSelected(e.target.checked ? new Set(data.leads.map((l) => l.id)) : new Set())}
                  />
                </th>
              )}
              <th>الاسم</th>
              <th>الهاتف</th>
              <th>واتساب</th>
              <th>الحالة</th>
              <th>{t.rep}</th>
              <th>{withAl(t.unit)}</th>
              <th>{withAl(t.campaign)}</th>
              <th />
            </tr>
          </thead>
          <tbody id="leads-tbody">
            {data.leads.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 9 : 8} className="empty-row">
                  {filtered ? `لا يوجد ${withoutAl(t.clients)} بهذه الفلاتر` : `لا يوجد ${withoutAl(t.clients)} بعد${canManage ? `. أضف أول ${t.client} بالزر الموجود بالأعلى.` : ''}`}
                </td>
              </tr>
            ) : (
              data.leads.map((lead) => (
                <tr key={lead.id} className={selected.has(lead.id) ? 'selected' : undefined}>
                  {canManage && (
                    <td className="sel-cell">
                      <input type="checkbox" aria-label={`تحديد ${lead.name}`} checked={selected.has(lead.id)} onChange={(e) => toggle(lead.id, e.target.checked)} />
                    </td>
                  )}
                  <td className="lead-name-cell">
                    <Link href={`/leads/${lead.id}`} style={{ color: "inherit", fontWeight: 600 }}>{lead.name}</Link>
                    {lead.source === 'public_form' && (
                      <>
                        {' '}
                        <span className="badge tone-brand" title={`سجّل نفسه من رابط ${withAl(t.unit)}`}>
                          🔗 من الرابط
                        </span>
                      </>
                    )}
                    {lead.notes && (
                      <div className="cell-sub lead-note" title={lead.notes}>
                        📝 {lead.notes}
                      </div>
                    )}
                  </td>
                  <td>
                    <CopyPhone phone={lead.phone} />
                    {lead.alt_phone && (
                      <div className="cell-sub">
                        {lead.alt_name || 'رقم آخر'}: <CopyPhone phone={lead.alt_phone} />
                      </div>
                    )}
                  </td>
                  <td>{lead.whatsapp_phone ? <CopyPhone phone={lead.whatsapp_phone} /> : <span style={{ color: 'var(--text-muted)' }}>نفس الرقم</span>}</td>
                  <td>
                    {canManage && lead.status !== ARCHIVED ? (
                      <button
                        type="button"
                        className="lead-status lead-status-btn"
                        style={{ color: STATUS_COLOR[lead.status] }}
                        title="تغيير الحالة"
                        aria-label={`تغيير حالة ${lead.name}`}
                        onClick={() => setStatusOf(lead)}
                      >
                        {lead.status_label && !['booked', 'examined', 'no_show', 'new'].includes(lead.status) ? lead.status_label : statusLabel(lead.status, t)} ▾
                      </button>
                    ) : (
                      <span className="lead-status" style={{ color: STATUS_COLOR[lead.status] }}>
                        {lead.status_label && !['booked', 'examined', 'no_show', 'new'].includes(lead.status) ? lead.status_label : statusLabel(lead.status, t)}
                      </span>
                    )}
                  </td>
                  <td>{lead.owner_name ?? <span style={{ color: 'var(--text-muted)' }}>في {t.pool}</span>}</td>
                  <td>{lead.doctor_name}</td>
                  <td>
                    {lead.campaign_name}
                    {(lead.version ?? 1) > 1 && <span className="lead-version" title={`التسجيل رقم ${lead.version} لنفس الشخص: نسخه السابقة في حملات أخرى أو قبل ذلك`}>v{lead.version}{lead.source ? ` · ${SOURCE_LABEL[lead.source] ?? lead.source}` : ''}</span>}
                    {lead.contacted_before && <span className="lead-version" style={{ color: 'var(--success)', background: 'color-mix(in srgb, var(--success) 14%, transparent)' }}>تم التواصل معه من قبل</span>}
                    {repeatWarning(lead) && <span className="lead-version" title="التكرار من العميل نفسه وليس من النظام" style={{ color: 'var(--warning)', background: 'var(--warning-soft)', fontWeight: 600 }}>{repeatWarning(lead)}</span>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" title="سجل النشاط" aria-label={`سجل نشاط ${lead.name}`} onClick={() => openHistory(lead)}>
                      🕘
                    </button>{' '}
                    {canManage && lead.status === ARCHIVED && (
                      <button type="button" title="استرجاع" aria-label={`استرجاع ${lead.name}`} onClick={() => restore(lead)}>
                        استرجاع
                      </button>
                    )}
                    {canManage && lead.status !== ARCHIVED && (
                      <>
                        <button type="button" title="تعديل" aria-label={`تعديل ${lead.name}`} onClick={() => setEditing(lead)}>
                          ✎
                        </button>{' '}
                        <button type="button" title="حذف" aria-label={`حذف ${lead.name}`} onClick={() => remove(lead)}>
                          🗑
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {data.total > PAGE_SIZE && (
          <div className="pager">
            <span>
              {start}–{data.offset + data.leads.length} من {data.total}
            </span>
            <span className="spacer" />
            <button type="button" disabled={filters.page <= 1 || loading} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>
              → السابق
            </button>
            <span>
              صفحة {filters.page} من {pages}
            </span>
            <button type="button" disabled={filters.page >= pages || loading} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>
              التالي ←
            </button>
          </div>
        )}
      </div>

      {editing && (
        <LeadForm
          terms={t}
          lead={editing === 'new' ? null : editing}
          doctors={doctors}
          reps={reps}
          services={services}
          statuses={statuses}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            toast(msg, 'good');
            reload();
          }}
          onOpenLead={(id) => {
            setEditing(null);
            openById(id);
          }}
        />
      )}

      {statusOf && (
        <LeadStatusDialog
          terms={t}
          lead={statusOf}
          statuses={statuses}
          services={services}
          onClose={() => setStatusOf(null)}
          onSaved={(msg) => {
            setStatusOf(null);
            toast(msg, 'good');
            reload();
          }}
        />
      )}

      {history && (
        <ModalShell title={`سجل ${history.lead.name}`} onClose={() => setHistory(null)} wide>
          {history.events === null ? (
            <p className="hint">جارٍ التحميل…</p>
          ) : (
            <ol className="lead-timeline">
              {history.events.map((e, i) => (
                <li key={i}>
                  <span className="lead-timeline-at">{formatDate(e.at)}</span>
                  <span>{eventText(e, t)}</span>
                </li>
              ))}
            </ol>
          )}
          <div className="modal-actions">
            <button type="button" onClick={() => setHistory(null)}>
              قفل
            </button>
          </div>
        </ModalShell>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

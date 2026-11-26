'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reminderState, splitWall, type BookingRow } from '../../lib/bookings';
import {
  emptyText,
  followupQuery,
  followupTabs,
  itemMatches,
  reasonLabel,
  tabNote,
  transferNote,
  type FollowupItem,
  type FollowupKind,
} from '../../lib/followups';
import { ApiError, apiRequest } from '../../lib/http';
import { statusLabel } from '../../lib/leads';
import { withAl, type Terms } from '../../lib/terms';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import type { Rep } from './LeadForm';
import { Select } from '../ui/Select';

const PAGE_SIZE = 50;
export type FollowupLists = Record<FollowupKind, FollowupItem[]>;
export interface FollowupFilters {
  from: string;
  to: string;
  owner: string;
}

/** "الخميس 2026-11-05 — 4:30 م" */
function When({ at }: { at: string | null | undefined }) {
  const w = splitWall(at);
  return (
    <>
      {w.weekday} <span dir="ltr">{w.date}</span> — {w.time}
    </>
  );
}

/**
 * المتابعات (the original's التذكيرات board) on /api/followups: the four lists the rep's app shows - promised calls,
 * bookings, leads never called, yesterday's unanswered - for every rep in reach, each tab with its count, a search
 * over the whole tab, and a bulk hand-over to one rep that says first what it will move.
 */
export function FollowupsView({
  terms: t,
  initial,
  initialFilters,
  reps,
  canManage,
}: {
  terms: Terms;
  initial: FollowupLists;
  initialFilters: FollowupFilters;
  reps: Rep[];
  canManage: boolean;
}) {
  const tabs = useMemo(() => followupTabs(t), [t]);
  const [kind, setKind] = useState<FollowupKind>('scheduled');
  const [lists, setLists] = useState<FollowupLists>(initial);
  const [filters, setFilters] = useState<FollowupFilters>(initialFilters);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState('');
  const [moving, setMoving] = useState(false);
  const first = useRef(true);
  const { toast, toasts } = useToasts();
  const { confirmDialog, dialog } = useDialogs();

  // all four at once, so every tab shows the count of the list it will draw
  const load = useCallback(
    async (f: FollowupFilters) => {
      setLoading(true);
      try {
        const answers = await Promise.all(tabs.map((tab) => apiRequest<{ items: FollowupItem[] }>(`/followups${followupQuery(tab.kind, f, tab.dated)}`)));
        setLists(Object.fromEntries(tabs.map((tab, i) => [tab.kind, answers[i].items])) as FollowupLists);
        setFailed(null);
      } catch (e) {
        setFailed(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
      } finally {
        setSelected(new Set());
        setLoading(false);
      }
    },
    [tabs],
  );

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPage(1);
    load(filters);
  }, [filters, load]);

  const tab = tabs.find((x) => x.kind === kind)!;
  const whole = lists[kind];
  const items = useMemo(() => (search.trim() ? whole.filter((it) => itemMatches(it, search)) : whole), [whole, search]);
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const allVisible = visible.length > 0 && visible.every((it) => selected.has(it.id));
  const [emptyHead, emptySub] = emptyText(kind, t);

  // a selection belongs to one tab: ids of different kinds are different rows
  function switchTab(k: FollowupKind) {
    setKind(k);
    setSelected(new Set());
    setPage(1);
  }

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  async function transfer() {
    const rep = reps.find((r) => r.user_id === target);
    if (!rep) return;
    const ids = [...selected];
    const ok = await confirmDialog(`تحويل ${ids.length} من "${tab.label}" لـ${rep.name}`, { sub: transferNote(kind, rep.name, t), confirmLabel: 'حوّل', danger: false });
    if (!ok) return;
    setMoving(true);
    try {
      const res = await apiRequest<{ moved_count: number; skipped: { id: number; message: string }[]; to_name: string | null }>('/followups/transfer', {
        method: 'POST',
        body: { kind, ids, user_id: rep.user_id },
      });
      const reasons = [...new Set(res.skipped.map((x) => x.message))];
      if (res.moved_count) toast(`حُوِّل ${res.moved_count} لـ${res.to_name ?? rep.name}${res.skipped.length ? `، و${res.skipped.length} تُركوا (${reasons.join('، ')})` : ''}`, 'good');
      else toast(`لم يُحوَّل أحد: ${reasons.join('، ')}`, 'warning');
      load(filters);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    } finally {
      setMoving(false);
    }
  }

  const extraHeads: Record<FollowupKind, string[]> = {
    scheduled: ['موعد المتابعة', 'السبب', `${withAl(t.booking)} باسم`, `حالة ${withAl(t.client)}`],
    bookings: [`موعد ${withAl(t.booking)}`, t.reminder],
    untouched: ['استلمه من', `حالة ${withAl(t.client)}`, 'المطلوب الآن'],
    second_day: ['استلمه من', `حالة ${withAl(t.client)}`, 'المطلوب الآن'],
  };

  function extraCells(it: FollowupItem) {
    if (kind === 'scheduled') {
      return (
        <>
          <td className="nowrap">
            <When at={it.at} />
            {it.overdue && <span className="badge tone-warning fu-badge">فات موعده</span>}
          </td>
          <td>{reasonLabel(it.reason, t)}</td>
          <td>{it.case_name || '—'}</td>
          <td>{statusLabel(it.status, t)}</td>
        </>
      );
    }
    if (kind === 'bookings') {
      const r = reminderState({ ...(it as unknown as BookingRow), status: 'scheduled', no_answer_count: it.no_answer_count ?? 0, reminder_late: !!it.reminder_late }, t);
      return (
        <>
          <td className="nowrap">
            <When at={it.at} />
            {it.visit_passed && <span className="badge tone-muted fu-badge">فات موعده</span>}
          </td>
          <td>
            <span className={`bk-reminder ${it.visit_passed ? 'muted' : r.tone}`}>{r.head}</span>
            {it.reminder_message_at && <span title="رسالة التذكير أُرسلت"> 📨</span>}
            {r.due && !it.visit_passed && (
              <div className={`cell-sub${r.tone === 'late' ? ' bk-late' : ''}`}>
                {r.tone === 'late' ? '⚠ تأخّر - كان ' : 'التذكير: '}
                <span dir="ltr">{r.due.date}</span> {r.due.time}
              </div>
            )}
          </td>
        </>
      );
    }
    return (
      <>
        <td className="nowrap">
          <When at={it.at} />
        </td>
        <td>{statusLabel(it.status, t)}</td>
        <td>{it.next_action ?? '—'}</td>
      </>
    );
  }

  return (
    <section className="followups">
      <div className="toolbar leads-head">
        <h3 style={{ margin: 0 }}>المتابعات</h3>
        <div className="toolbar leads-tools">
          <label htmlFor="followups-q" className="sr-only">
            بحث في القائمة
          </label>
          <input
            type="search"
            id="followups-q"
            placeholder="ابحث في القائمة كلها: اسم / حالة / رقم"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {reps.length > 0 && (
            <>
              <label htmlFor="followups-rep" className="sr-only">
                {t.rep}
              </label>
              <Select id="followups-rep" value={filters.owner} onChange={(e) => setFilters((f) => ({ ...f, owner: e.target.value }))}>
                <option value="">كل {t.reps}</option>
                {reps.map((r) => (
                  <option key={r.user_id} value={r.user_id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>
      </div>

      <div className="toolbar fu-bar">
        <div className="section-tabs fu-tabs" role="tablist" aria-label="نوع المتابعة">
          {tabs.map((x) => (
            <button key={x.kind} type="button" role="tab" aria-selected={x.kind === kind} onClick={() => switchTab(x.kind)}>
              {x.label} <span className="tab-count">{lists[x.kind].length}</span>
            </button>
          ))}
        </div>
        {/* only the two appointment tabs read dates: a range shown on a state tab would be a control that does nothing */}
        {tab.dated && (
          <fieldset className="bk-range fu-range">
            <legend>من</legend>
            <label className="sr-only" htmlFor="followups-from">
              من تاريخ
            </label>
            <input type="date" id="followups-from" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
            <span>لـ</span>
            <label className="sr-only" htmlFor="followups-to">
              لـ تاريخ
            </label>
            <input type="date" id="followups-to" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
            {(filters.from || filters.to) && (
              <button type="button" className="link-btn" onClick={() => setFilters((f) => ({ ...f, from: '', to: '' }))} title="احذف التاريخين واعرض كل الأيام">
                كل الأيام
              </button>
            )}
          </fieldset>
        )}
      </div>

      {failed ? (
        <div className="empty" role="alert">
          <strong>{failed}</strong>
          <div>
            <button type="button" className="link-btn" onClick={() => load(filters)}>
              حاول مرة أخرى
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="empty">
          <strong>{search.trim() ? `لا يوجد في هذه القائمة ما يتضمن «${search.trim()}»` : emptyHead}</strong>
          <div>{search.trim() ? `تضم القائمة ${whole.length} صفًا — امسح البحث لعرضها.` : emptySub}</div>
        </div>
      ) : (
        <>
          <p className="ws-note" aria-live="polite">
            {search.trim() ? `${items.length} من ${whole.length} في القائمة فيهم «${search.trim()}».` : tabNote(kind, items, t)}
          </p>

          {canManage && selected.size > 0 && (
            <div className="bulk-bar" role="region" aria-label="تحويل المتحدد">
              <span className="count">المحدد: {selected.size}</span>
              <label className="sr-only" htmlFor="followups-target">
                {t.rep} الذي سيستلم
              </label>
              <Select id="followups-target" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">اختر {t.rep}</option>
                {reps.map((r) => (
                  <option key={r.user_id} value={r.user_id}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <button type="button" className="primary" disabled={!target || moving} onClick={transfer}>
                {moving ? 'جارٍ التحويل…' : 'تحويل'}
              </button>
              <span className="spacer" />
              <button type="button" className="link-btn" onClick={() => setSelected(new Set())}>
                إلغاء التحديد
              </button>
            </div>
          )}

          <div className="table-wrap" aria-busy={loading}>
            <table id="followups-table" className={loading ? 'is-loading' : undefined}>
              <thead>
                <tr>
                  <th className="fu-name">
                    {canManage ? (
                      <label className="ws-pick">
                        <input
                          type="checkbox"
                          aria-label="تحديد كل الصفحة"
                          checked={allVisible}
                          onChange={(e) =>
                            setSelected((s) => {
                              const n = new Set(s);
                              for (const it of visible) e.target.checked ? n.add(it.id) : n.delete(it.id);
                              return n;
                            })
                          }
                        />
                        {t.client}
                      </label>
                    ) : (
                      t.client
                    )}
                  </th>
                  <th>الهاتف</th>
                  <th>{withAl(t.unit)}</th>
                  <th>{withAl(t.service)}</th>
                  <th>ملاحظات</th>
                  {extraHeads[kind].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                  <th>{withAl(t.rep)} المسؤول</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((it) => (
                  <tr key={it.id} className={[selected.has(it.id) && 'selected', kind === 'scheduled' && it.overdue && 'warn-row'].filter(Boolean).join(' ') || undefined}>
                    <td className="fu-name">
                      {canManage ? (
                        <label className="ws-pick">
                          <input type="checkbox" aria-label={`تحديد ${it.lead_name}`} checked={selected.has(it.id)} onChange={(e) => toggle(it.id, e.target.checked)} />
                          <span>{it.lead_name}</span>
                        </label>
                      ) : (
                        it.lead_name
                      )}
                    </td>
                    <td className="nowrap">
                      <span dir="ltr">{it.lead_phone}</span>
                      {it.alt_phone && (
                        <div className="cell-sub">
                          {it.alt_name || 'رقم آخر'}: <span dir="ltr">{it.alt_phone}</span>
                        </div>
                      )}
                    </td>
                    <td className="nowrap">{it.doctor_name}</td>
                    <td>{it.service_name || '—'}</td>
                    <td className="fu-notes">{it.notes || '—'}</td>
                    {extraCells(it)}
                    <td className="nowrap">{it.rep_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {items.length > PAGE_SIZE && (
            <div className="pager">
              <span>
                {(current - 1) * PAGE_SIZE + 1}–{(current - 1) * PAGE_SIZE + visible.length} من {items.length}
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
        </>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

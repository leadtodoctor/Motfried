'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { splitWall } from '../../lib/bookings';
import { EMPTY_OVERDUE_FILTERS, overdueQuery, reasonLabel, type OverdueFilters, type OverduePage } from '../../lib/followups';
import { ApiError, apiRequest } from '../../lib/http';
import { SEARCH_DELAY_MS, SEARCH_DELAY_TEXT } from '../../lib/search';
import type { Terms } from '../../lib/terms';
import type { Campaign, Doctor } from '../../lib/types';
import { DateRangeField, doctorSince } from '../ui/DatePicker';
import { floorOf, laterDay, useDateFloors } from '../../lib/dateFloors';
import { Select } from '../ui/Select';

const PAGE_SIZES = [25, 50, 100, 200];

/**
 * المتابعات المتأخرة on /api/followups/overdue: every promised call whose time has passed, oldest first. The filters,
 * the search words, the page and its size all go to the server, which sends one page and how many match in all. The
 * search is sent five seconds after the last key, so typing a name is one request, not one per letter.
 */
export function OverdueView({ terms: t, initial, initialError, doctors }: { terms: Terms; initial: OverduePage | null; initialError: string | null; doctors: Doctor[] }) {
  const [data, setData] = useState<OverduePage | null>(initial);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<OverdueFilters>(EMPTY_OVERDUE_FILTERS);
  const [search, setSearch] = useState('');
  // the words the rows on screen were searched with: `search` catches up with it five seconds after the typing stops
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(initial?.limit ?? 50);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  // the rep list stays the one from the unfiltered page, so picking a rep never empties the picker
  const [reps, setReps] = useState(initial?.reps ?? []);
  const first = useRef(true);
  const seq = useRef(0);

  const load = useCallback(async (f: OverdueFilters, q: string, p: number, l: number) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await apiRequest<OverduePage>(`/followups/overdue${overdueQuery(f, { q, page: p, limit: l })}`);
      if (mine !== seq.current) return;
      setData(res);
      setError(null);
      if (!f.owner && res.reps.length) setReps(res.reps);
    } catch (e) {
      if (mine !== seq.current) return;
      setData(null);
      setError(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    load(filters, query, page, limit);
  }, [filters, query, page, limit, load]);

  // debounce: every key restarts the five seconds; only the words standing when they run out are searched
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      setPage(1);
      setQuery(search);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!filters.doctor_id) return setCampaigns([]);
    apiRequest<Campaign[]>(`/doctors/${filters.doctor_id}/campaigns`).then(setCampaigns).catch(() => setCampaigns([]));
  }, [filters.doctor_id]);

  // the chosen doctor's (or the only one's) dates start on the day it joined the system
  // (not the rep's: a lead handed over keeps its older appointments)
  const floors = useDateFloors();
  const since = laterDay(doctorSince(doctors.find((d) => String(d.id) === String(filters.doctor_id)) ?? (doctors.length === 1 ? doctors[0] : undefined)), floorOf(floors, { campaign: filters.campaign_id }));
  useEffect(() => {
    if (!since) return;
    setFilters((f) => {
      const up = (d: string) => (d && d < since ? since : d);
      const next = { ...f, from: up(f.from), to: up(f.to) };
      return next.from !== f.from || next.to !== f.to ? next : f;
    });
  }, [since]);
  const setFilter = <K extends keyof OverdueFilters>(k: K, v: OverdueFilters[K]) => {
    setPage(1);
    setFilters((f) => ({ ...f, [k]: v, ...(k === 'doctor_id' && { campaign_id: '' }) }));
  };

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = data?.pages ?? 1;
  const current = data?.page ?? page;
  const offset = (current - 1) * (data?.limit ?? limit);
  const filtered = !!(query.trim() || search.trim() || Object.values(filters).some(Boolean));
  const waiting = search !== query;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" style={{ padding: 16, borderColor: total ? 'var(--critical)' : undefined }}>
        <h3 style={{ margin: 0 }}>{total} متابعة متأخرة{filtered ? ' حسب البحث والفلاتر' : ''}</h3>
        <p className="hint" style={{ margin: '4px 0 0' }}>
          {total ? `${t.clients} بانتظار الاتصال الآن.` : filtered ? 'لا توجد متابعات متأخرة تطابق البحث والفلاتر.' : 'جميع المتابعات في موعدها.'}
        </p>
      </div>

      <div className="card" style={{ padding: 16 }}>
        <div className="toolbar leads-filters" style={{ flexWrap: 'wrap' }}>
          <label htmlFor="overdue-search" className="sr-only">
            بحث في المتابعات المتأخرة
          </label>
          <input
            type="search"
            id="overdue-search"
            placeholder="ابحث بالاسم أو الرقم أو السبب"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 240, minWidth: 0 }}
          />
          <label className="sr-only" htmlFor="overdue-owner">
            {t.rep}
          </label>
          <Select id="overdue-owner" value={filters.owner} onChange={(e) => setFilter('owner', e.target.value)}>
            <option value="">كل {t.reps}</option>
            {reps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="overdue-doctor">
            {t.unit}
          </label>
          <Select id="overdue-doctor" value={filters.doctor_id} onChange={(e) => setFilter('doctor_id', e.target.value)}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          {filters.doctor_id && (
            <>
              <label className="sr-only" htmlFor="overdue-campaign">
                {t.campaign}
              </label>
              <Select id="overdue-campaign" value={filters.campaign_id} onChange={(e) => setFilter('campaign_id', e.target.value)}>
                <option value="">كل {t.campaigns}</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </>
          )}
          <label className="sr-only" htmlFor="overdue-reason">
            السبب
          </label>
          <Select id="overdue-reason" value={filters.reason} onChange={(e) => setFilter('reason', e.target.value as OverdueFilters['reason'])}>
            <option value="">كل الأسباب</option>
            <option value="promise">وعد الموظف</option>
            <option value="no_show">لم يحضر</option>
            <option value="unconfirmed">لم يؤكد الموعد</option>
          </Select>
          <DateRangeField
            id="overdue-range"
            aria-label="فترة الموعد"
            placeholder="كل المواعيد"
            from={filters.from}
            to={filters.to}
            min={since}
            onChange={(r) => {
              setPage(1);
              setFilters((f) => ({ ...f, ...r }));
            }}
          />
          {filtered && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setSearch('');
                setQuery('');
                setPage(1);
                setFilters(EMPTY_OVERDUE_FILTERS);
              }}
            >
              مسح الفلاتر
            </button>
          )}
        </div>
        <p className="hint" style={{ margin: 0 }} aria-live="polite">
          {waiting ? `سيبدأ البحث بعد ${SEARCH_DELAY_TEXT} من آخر حرف…` : loading ? 'جاري التحميل…' : `يبدأ البحث بعد ${SEARCH_DELAY_TEXT} من التوقف عن الكتابة.`}
        </p>
      </div>

      {error && (
        <p className="hint" role="alert">
          {error}
        </p>
      )}

      {items.length > 0 && (
        <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
          <table>
            <thead>
              <tr>
                <th>الموعد</th>
                <th>{t.client}</th>
                <th>الجوال</th>
                <th>السبب</th>
                <th>الموظف</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const w = splitWall(i.at);
                return (
                  <tr key={`${i.id}-${i.lead_id}`}>
                    <td className="nowrap">
                      {w.date} · {w.time}
                    </td>
                    <td>
                      <Link href={`/leads/${i.lead_id}`}>{i.lead_name}</Link>
                    </td>
                    <td dir="ltr" className="nowrap">
                      {i.lead_phone}
                    </td>
                    <td className="hint">{reasonLabel(i.reason, t)}</td>
                    <td>{i.rep_name}</td>
                    <td className="nowrap">
                      <a className="btn primary" href={`tel:${i.lead_phone}`}>
                        اتصال
                      </a>{' '}
                      <a className="btn" href={`https://wa.me/${i.lead_phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">
                        واتساب
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 && (
        <div className="pager">
          <span>
            {offset + 1}–{offset + items.length} من {total}
          </span>
          <label className="sr-only" htmlFor="overdue-limit">
            عدد الصفوف في الصفحة
          </label>
          <Select
            id="overdue-limit"
            value={String(limit)}
            onChange={(e) => {
              setPage(1);
              setLimit(Number(e.target.value));
            }}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} في الصفحة
              </option>
            ))}
          </Select>
          <span className="spacer" />
          <button type="button" disabled={loading || current <= 1} onClick={() => setPage(current - 1)}>
            → السابق
          </button>
          <span>
            صفحة {current} من {pages}
          </span>
          <button type="button" disabled={loading || current >= pages} onClick={() => setPage(current + 1)}>
            التالي ←
          </button>
        </div>
      )}
    </div>
  );
}

'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CAMPAIGN_PAGE_SIZE, campaignsQuery, type CampaignRow, type CampaignsPage, type CampaignTab } from '../../lib/campaigns';
import { ApiError, apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { withAl, type Terms } from '../../lib/terms';
import { askConfirm } from '../ui/ConfirmHost';
import { CampaignForceDelete } from './CampaignForceDelete';
import { Select } from '../ui/Select';

const EASE = [0.23, 1, 0.32, 1] as const;

/** Copies the campaign's registration link, to send to a lead or put in an ad. */
function CopyFormLink({ url }: { url: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setState('done'); } catch { setState('fail'); }
    setTimeout(() => setState('idle'), 1800);
  };
  return <button type="button" className="btn" onClick={copy} title={url}>{state === 'done' ? 'تم النسخ ✓' : state === 'fail' ? 'تعذّر النسخ' : 'نسخ رابط التسجيل'}</button>;
}

/** Active or inactive as the company marks it with the campaign's toggle. */
const isActive = (c: CampaignRow) => c.active !== false;

const FILTERS: [CampaignTab, string][] = [
  ['all', 'الكل'],
  ['active', 'النشطة'],
  ['inactive', 'غير النشطة'],
  ['noSheet', 'بدون شيت'],
  ['noForm', 'بدون فورم'],
];

/** The search goes to the server only after the typing has stopped this long; each new key starts the wait again. */
const SEARCH_DELAY_MS = 5000;
const PAGE_SIZES = [25, 50, 100, 200];

/**
 * الحملات: the company's campaigns with their doctors, service, leads and results link; a new one starts the wizard.
 * The search words (sent five seconds after the last key), the doctor, the tab, the page and its size all go to the
 * server, which sends one page, how many match, and every tab's count under the same search and doctor.
 */
export function CampaignsView({ terms: t, initial, doctors, canManage }: { terms: Terms; initial: CampaignsPage; doctors: Doctor[]; canManage: boolean }) {
  const router = useRouter();
  const [moving, setMoving] = useState<number | null>(null);
  const [note, setNote] = useState<{ id: number; text: string; bad?: boolean } | null>(null);
  const [filter, setFilter] = useState<CampaignTab>('all');
  const [data, setData] = useState<CampaignsPage>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  // the words the rows on screen were searched with: `search` catches up with it five seconds after the typing stops
  const [query, setQuery] = useState('');
  const [doctor, setDoctor] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(initial.limit || CAMPAIGN_PAGE_SIZE);
  const first = useRef(true);
  const seq = useRef(0);
  const [toggling, setToggling] = useState<number | null>(null);
  const [forcing, setForcing] = useState<CampaignRow | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);

  const load = useCallback(async (f: { q: string; doctor: string; tab: CampaignTab; page: number; limit: number }) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await apiRequest<CampaignsPage>(`/campaigns/browse${campaignsQuery(f)}`);
      if (mine !== seq.current) return;
      setData(res);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);
  const reload = () => load({ q: query, doctor, tab: filter, page, limit });

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    load({ q: query, doctor, tab: filter, page, limit });
  }, [query, doctor, filter, page, limit, load]);

  // debounce: every key restarts the five seconds; only the words standing when they run out are searched
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      setPage(1);
      setQuery(search);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, query]);

  async function toggleActive(c: CampaignRow) {
    setToggling(c.id);
    try {
      await apiRequest(`/campaigns/${c.id}/active`, { method: 'PUT', body: { active: !isActive(c) } });
      setNote(null);
      await reload();
      router.refresh();
    } catch (e) {
      setNote({ id: c.id, bad: true, text: e instanceof Error ? e.message : 'تعذّر تغيير الحالة' });
    } finally {
      setToggling(null);
    }
  }
  const shown = data.items;
  const counts = data.counts;
  const filtered = !!(query.trim() || search.trim() || doctor);
  const waiting = search !== query;
  const offset = (data.page - 1) * data.limit;

  async function remove(c: CampaignRow) {
    // leads or sheets still on it: the forced delete, confirmed by typing the campaign's name
    if (c.leads > 0 || c.sheets > 0) {
      setNote(null);
      setForcing(c);
      return;
    }
    if (!(await askConfirm(`حذف «${c.name}»؟`, { sub: `تُحذف ${withAl(t.campaign)} ورسائلها ورابط نتائجها وربط موظفي الـ Call Center بها. لا يمكن التراجع.`, confirmLabel: 'حذف' }))) return;
    try {
      await apiRequest(`/campaigns/${c.id}`, { method: 'DELETE' });
      setNote(null);
      await reload();
      router.refresh();
    } catch (e) {
      setNote({ id: c.id, bad: true, text: e instanceof Error ? e.message : 'تعذّر الحذف' });
    }
  }

  const doctorsOf = (c: CampaignRow) => (c.allDoctors ? `جميع ${withAl(t.units)}` : c.doctorName ? c.doctorName : `${c.doctorCount} ${c.doctorCount > 2 ? t.units : t.unit}`);
  return (
    <section>
      {forcing && (
        <CampaignForceDelete campaignId={forcing.id} word={t.campaign} onClose={() => setForcing(null)}
          onDone={(text) => { setForcing(null); setDeleted(text); reload(); router.refresh(); }} />
      )}
      {deleted && <p className="hint" role="status" style={{ color: 'var(--good)' }}>{deleted}</p>}
      <div className="section-head">
        <h3>{t.campaigns}</h3>
        {canManage && (
          <Link href="/campaigns/new" className="btn primary" data-guide="new-campaign">
            + إنشاء {t.campaign} جديدة
          </Link>
        )}
      </div>
      <p className="hint">أنشئ {withAl(t.campaign)} خطوة بخطوة: الخدمة، {withAl(t.units)}، الرسائل، الـ Call Center، مصدر الليدز، ثم رابط تسجيل الليدز ورابط النتائج.</p>
      {counts.all === 0 && !filtered && !loading ? (
        <div className="empty">
          <strong>لا توجد {t.campaigns} بعد</strong>ابدأ بإنشاء أول {t.campaign} لربط مصدر الليدز ومتابعة النتائج.
        </div>
      ) : (
        <>
        <div className="cw-seg cw-filter" role="tablist" aria-label={`تصفية ${withAl(t.campaigns)}`}>
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => { setPage(1); setFilter(k); }}>
              {filter === k && <motion.span layoutId="cw-filter-pill" className="cw-seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span>{label} ({counts[k] ?? 0})</span>
            </button>
          ))}
        </div>
        <div className="toolbar cw-tools">
          <label htmlFor="campaigns-search" className="sr-only">بحث في {withAl(t.campaigns)}</label>
          <input type="search" id="campaigns-search" placeholder={`ابحث باسم ${withAl(t.campaign)} أو ${withAl(t.service)}`} value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 260, minWidth: 0 }} />
          <label className="sr-only" htmlFor="campaigns-doctor">{t.unit}</label>
          <Select id="campaigns-doctor" value={doctor} onChange={(e) => { setPage(1); setDoctor(e.target.value); }}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          {filtered && (
            <button type="button" className="link-btn" onClick={() => { setSearch(''); setQuery(''); setDoctor(''); setPage(1); }}>مسح البحث والفلتر</button>
          )}
          <span className="hint" style={{ margin: 0 }} aria-live="polite">
            {waiting ? 'سيبدأ البحث بعد 5 ثوانٍ من آخر حرف…' : loading ? 'جارٍ التحميل…' : ''}
          </span>
        </div>
        {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
        {shown.length === 0 ? (
          <div className="empty"><strong>لا توجد {t.campaigns} هنا</strong>{filtered ? `لا توجد ${t.campaigns} تطابق البحث أو ${withAl(t.unit)} المختار في هذا التبويب.` : `لا توجد ${t.campaigns} تطابق هذا الفلتر.`}</div>
        ) : (
        <div className="cw-list" style={{ opacity: loading ? 0.6 : 1 }}>
          {shown.map((c, i) => (
            <motion.div key={c.id} className="card cw-row" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: Math.min(i, 12) * 0.04, ease: EASE }} whileHover={{ y: -2 }}>
              <div className="cw-row-main">
                <b>{c.name}</b>
                <small>
                  {c.serviceName ?? `بدون ${t.service}`} · {c.doctorId === null && !c.allDoctors && c.doctorCount === 0 ? `لم يُحدَّد ${withAl(t.units)} بعد` : doctorsOf(c)}
                </small>
              </div>
              <div className="cw-row-stats">
                <span className={`pill ${isActive(c) ? 'good' : 'muted'}`}>{isActive(c) ? 'نشطة' : 'غير نشطة'}</span>
                <span><b>{c.leads.toLocaleString('ar-EG-u-nu-latn')}</b> ليد</span>
                <span><b>{c.sheets}</b> شيت</span>
                {c.form && <span className={`pill ${c.form.enabled ? 'good' : 'muted'}`}>{c.form.enabled ? 'رابط التسجيل مفعّل' : 'رابط التسجيل متوقف'}</span>}
                <span className={`pill ${c.portal === 'on' ? 'good' : 'muted'}`}>{c.portal === 'on' ? 'رابط النتائج مفعّل' : c.portal === 'off' ? 'رابط النتائج متوقف' : 'بدون رابط نتائج'}</span>
              </div>
              {canManage && (
                <div className="cw-row-actions">
                  <button type="button" className="btn" disabled={toggling === c.id} onClick={() => toggleActive(c)}>
                    {toggling === c.id ? 'جارٍ الحفظ…' : isActive(c) ? 'إيقاف' : 'تفعيل'}
                  </button>
                  {c.form?.enabled && <CopyFormLink url={c.form.url} />}
                  <Link href={`/upload?campaign=${c.id}`} className="btn primary" data-guide="add-leads">
                    + إضافة ليدز
                  </Link>
                  {!c.isGeneral && (
                    <Link href={`/campaigns/${c.id}`} className="btn" data-guide="manage-campaign">
                      إدارة
                    </Link>
                  )}
                  {(c.leads > 0 || c.sheets > 0) && (
                    <button type="button" className="btn" aria-expanded={moving === c.id} onClick={() => { setMoving(moving === c.id ? null : c.id); setNote(null); }}>نقل</button>
                  )}
                  {!c.isGeneral && (
                    <button type="button" className="btn" style={{ color: 'var(--critical)' }} onClick={() => remove(c)}>حذف</button>
                  )}
                </div>
              )}
              <AnimatePresence initial={false}>
                {moving === c.id && (
                  <MovePanel key="move" t={t} from={c} onDone={(text) => { setMoving(null); setNote({ id: c.id, text }); reload(); router.refresh(); }} />
                )}
              </AnimatePresence>
              {note?.id === c.id && <p className="hint" role={note.bad ? 'alert' : 'status'} style={{ flexBasis: '100%', margin: 0, color: note.bad ? 'var(--critical)' : 'var(--good)' }}>{note.text}</p>}
            </motion.div>
          ))}
        </div>
        )}
        {data.total > 0 && (
          <div className="pager">
            <span>{offset + 1}–{offset + shown.length} من {data.total}</span>
            <label className="sr-only" htmlFor="campaigns-limit">عدد {withAl(t.campaigns)} في الصفحة</label>
            <Select id="campaigns-limit" value={String(limit)} onChange={(e) => { setPage(1); setLimit(Number(e.target.value)); }}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} في الصفحة</option>)}
            </Select>
            <span className="spacer" />
            <button type="button" disabled={loading || data.page <= 1} onClick={() => setPage(data.page - 1)}>→ السابق</button>
            <span>صفحة {data.page} من {data.pages}</span>
            <button type="button" disabled={loading || data.page >= data.pages} onClick={() => setPage(data.page + 1)}>التالي ←</button>
          </div>
        )}
        </>
      )}
    </section>
  );
}

/** Moving a campaign's leads and/or sheets to another campaign, before deleting it or to merge two. */
function MovePanel({ t, from, onDone }: { t: Terms; from: CampaignRow; onDone: (text: string) => void }) {
  // the page shows one page of campaigns; any of the company's campaigns can take them
  const [rows, setRows] = useState<CampaignRow[] | null>(null);
  useEffect(() => {
    apiRequest<CampaignRow[]>('/campaigns').then(setRows).catch(() => setRows([]));
  }, []);
  const targets = (rows ?? []).filter((r) => r.id !== from.id);
  const [to, setTo] = useState('');
  const [leads, setLeads] = useState(from.leads > 0);
  const [sheets, setSheets] = useState(from.sheets > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = targets.find((r) => String(r.id) === to);

  async function run() {
    if (!target || (!leads && !sheets)) return;
    const what = [leads && `${from.leads} ليد`, sheets && `${from.sheets} شيت`].filter(Boolean).join(' و');
    if (!(await askConfirm(`نقل ${what} من «${from.name}» إلى «${target.name}»؟`, { sub: 'تبقى الليدز مع موظفيها بكل مكالماتها وحجوزاتها، وتُحسب نتائجها لـ' + withAl(t.campaign) + ' الجديدة. الشيتات تُدخل ليداتها الجديدة هناك.', confirmLabel: 'نقل', danger: false }))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ leads: number; sheets: number }>(`/campaigns/${from.id}/move`, { method: 'POST', body: { toCampaignId: target.id, leads, sheets } });
      onDone(`نُقل ${r.leads} ليد و${r.sheets} شيت إلى «${target.name}».${from.isGeneral ? '' : ` يمكنك الآن حذف «${from.name}».`}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر النقل');
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div className="cw-move" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE }}>
      <div className="cw-move-inner">
        <label className="cw-move-to">
          <span>انقل إلى</span>
          <Select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">{rows === null ? 'جارٍ التحميل…' : `اختر ${t.campaign}`}</option>
            {targets.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </label>
        <label className="cw-move-check"><input type="checkbox" checked={leads} disabled={from.leads === 0} onChange={(e) => setLeads(e.target.checked)} />الليدز ({from.leads})</label>
        <label className="cw-move-check"><input type="checkbox" checked={sheets} disabled={from.sheets === 0} onChange={(e) => setSheets(e.target.checked)} />الشيتات ({from.sheets})</label>
        <button type="button" className="btn primary" disabled={busy || !target || (!leads && !sheets)} onClick={run}>{busy ? 'جارٍ النقل…' : 'نقل'}</button>
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)', margin: '6px 0 0' }}>{error}</p>}
    </motion.div>
  );
}

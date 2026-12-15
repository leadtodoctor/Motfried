'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { PlanFollowupView } from './PlanFollowupView';
import { cairoToday } from '../../lib/bookings';
import { formatDate } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import { useTerms } from '../shell/TermsProvider';
import { withAl, withoutAl } from '../../lib/terms';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';
import { askConfirm } from '../ui/ConfirmHost';

interface WorkRep { id: string; name: string; active: boolean; primaryDoctorName: string | null; primaryCampaignName?: string | null; activeCount: number; todayCount: number; totalCount: number }
interface PoolCampaign { id: number; name: string; doctorName: string | null; unowned: number; returned?: number; oldestCreatedAt: string | null; linkedReps: { id: string; name: string; rank: string }[] }
interface CountRep { id: string; name: string; teamId: number | null; scheduled: number; bookings: number; untouched: number; secondDay: number; attendance?: number; examined?: number; total: number }
interface Counts { date: string; reps: CountRep[]; totals: Omit<CountRep, 'id' | 'name' | 'teamId'> }
interface LinkRep {
  id: string; name: string; teamId: number | null;
  primaryDoctorId: number | null; secondaryDoctorId: number | null; tertiaryDoctorId: number | null;
  primaryDoctorName?: string | null; secondaryDoctorName?: string | null; tertiaryDoctorName?: string | null;
  primaryCampaignId?: number | null; secondaryCampaignId?: number | null; tertiaryCampaignId?: number | null;
  primaryCampaignName?: string | null; secondaryCampaignName?: string | null; tertiaryCampaignName?: string | null;
  recentCalls: number; recentBookings: number; leadsToday: number; away: boolean;
}
interface CampaignOpt { id: number; doctorId: number | null; doctorName?: string | null; name: string; waiting: number }
interface Assignments { day: string; windowDays: number; windowFrom?: string; reps: LinkRep[]; campaigns?: CampaignOpt[] }
type Rank = 'primary' | 'secondary' | 'tertiary';
const RANKS: Rank[] = ['primary', 'secondary', 'tertiary'];
const campaignKey = (r: Rank) => `${r}CampaignId` as const;
const doctorKey = (r: Rank) => `${r}DoctorId` as const;

const errText = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ');

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try { setData(await apiRequest<T>(path)); setError(null); } catch (e) { setError(errText(e)); }
  }, [path]);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, reload };
}

const Warn = ({ n }: { n: number }) => (n > 0 ? <span className="pill warn">{n}</span> : <>0</>);

/** الشغل المستني: what each rep still owes on a day, the app's own tabs counted per rep (GET /api/followups/counts). */
function BacklogTable() {
  const t = useTerms();
  const [date, setDate] = useState(cairoToday());
  const { data, error } = useLoad<Counts>(`/followups/counts?date=${date}`);
  const reps = useMemo(() => [...(data?.reps ?? [])].sort((a, b) => b.total - a.total), [data]);
  return (
    <section className="card ops-card">
      <div className="ops-head">
        <h3>العمل المنتظر</h3>
        <DateField value={date} onChange={setDate} aria-label="اليوم" />
      </div>
      <p className="hint">التبويبات نفسها التي يراها الموظفون في التطبيق. «متابعة لاحقة» و«الحجوزات» تُحسب لليوم المختار، و«لم يتصل بها أحد» حالة حتى هذا اليوم وتحتاج إلى متابعتك.</p>
      {error && <p className="hint" role="alert">{error}</p>}
      <div className="table-wrap">
        <table className="ops-table">
          <thead><tr><th>{t.reps}</th><th>{t.status_follow_up}</th><th>{t.bookings}</th><th>لم يتصل بها أحد</th><th>فات موعدها</th><th>{t.status_examined}</th><th>الإجمالي</th></tr></thead>
          <tbody>
            {data && reps.length === 0 && <tr><td colSpan={8} className="hint">لا يوجد موظفون.</td></tr>}
            {reps.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{r.scheduled}</td><td>{r.bookings}</td>
                <td>{r.untouched > 0 ? <span className="pill bad">{r.untouched}</span> : 0}</td>
                <td><Warn n={r.attendance ?? 0} /></td><td>{r.examined ?? 0}</td><td><b>{r.total}</b></td>
              </tr>
            ))}
          </tbody>
          {data && reps.length > 0 && (
            <tfoot>
              <tr>
                <th>الإجمالي</th><th>—</th><th>{data.totals.scheduled}</th><th>{data.totals.bookings}</th><th>{data.totals.untouched}</th>
                <th>{data.totals.attendance ?? 0}</th><th>{data.totals.examined ?? 0}</th><th>{data.totals.total}</th>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

type WorkTab = 'backlog' | 'plan' | 'pool' | 'manual';

/**
 * حمل العمل والتوزيع اليدوي, in the original's four tabs: what each rep still owes, the examined clients who have not
 * started the plan, what waits in each campaign's stock, and who holds how much (with handing a rep's leads on, or back
 * to the stock, for the day someone is away). The open tab is kept in the address (#plan, #pool…).
 */
export function WorkloadView({ planWord = 'الخطة' }: { planWord?: string }) {
  const t = useTerms();
  const [tab, setTab] = useState<WorkTab>('backlog');
  const work = useLoad<{ reps: WorkRep[] }>('/distribution/workload');
  const pool = useLoad<{ campaigns: PoolCampaign[] }>('/distribution/pool');
  useEffect(() => {
    const h = window.location.hash.slice(1) as WorkTab;
    if (['backlog', 'plan', 'pool', 'manual'].includes(h)) setTab(h);
  }, []);
  const pick = (k: WorkTab) => { setTab(k); window.history.replaceState(null, '', `#${k}`); };
  const stock = (pool.data?.campaigns ?? []).reduce((n, c) => n + c.unowned, 0);
  const holding = (work.data?.reps ?? []).reduce((n, r) => n + r.activeCount, 0);
  const tabs: [WorkTab, string, number | null][] = [
    ['backlog', 'العمل المنتظر', null],
    ['plan', `كشف ولم يبدأ ${withAl(planWord)}`, null],
    ['pool', `مخزون ${withAl(t.units)}`, pool.data ? stock : null],
    ['manual', 'حمل العمل والتوزيع اليدوي', work.data ? holding : null],
  ];
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="ca-tabs wl-tabs" role="tablist" aria-label="أقسام حمل العمل">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : undefined} onClick={() => pick(k)}>
            {tab === k && <span className="ca-tab-pill" />}
            <span>{label}{n != null ? ` (${n})` : ''}</span>
          </button>
        ))}
      </div>
      {tab === 'backlog' && <BacklogTable />}
      {tab === 'plan' && <PlanFollowupView planWord={planWord} />}
      {tab === 'pool' && <PoolTable version={0} />}
      {tab === 'manual' && <ManualTable data={work.data} error={work.error} onChanged={() => { work.reload(); pool.reload(); }} />}
    </div>
  );
}

/** Who holds how much, and handing a rep's open leads to colleagues or back to the stock (POST /distribution/redistribute, /return-to-pool). */
function ManualTable({ data, error, onChanged }: { data: { reps: WorkRep[] } | null; error: string | null; onChanged: () => void }) {
  const t = useTerms();
  const [handing, setHanding] = useState<string | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const reps = data?.reps ?? [];
  const max = Math.max(1, ...reps.map((r) => r.activeCount));

  async function back(r: WorkRep) {
    if (!(await askConfirm(`إعادة عملاء ${r.name} إلى المخزون؟`, { sub: 'يعود العملاء الجدد ومن «لم يرد» إلى مخزون حملاتهم ليسحبهم غيره، ويبقى المهتمون والمحجوزون معه.', confirmLabel: 'إعادة' }))) return;
    setBusy(true); setNote(null);
    try {
      const out = await apiRequest<{ returnedCount: number; keptCount: number }>('/distribution/return-to-pool', { method: 'POST', body: { fromUserId: r.id } });
      setNote({ tone: 'good', text: `عاد ${out.returnedCount} من العملاء إلى المخزون${out.keptCount ? `، وبقي ${out.keptCount} من المهتمين أو المحجوزين مع ${r.name}` : ''}.` });
      onChanged();
    } catch (e) { setNote({ tone: 'bad', text: errText(e) }); } finally { setBusy(false); }
  }

  async function hand(r: WorkRep) {
    if (!targets.length) return;
    const names = reps.filter((x) => targets.includes(x.id)).map((x) => x.name).join('، ');
    if (!(await askConfirm(`توزيع عملاء ${r.name} على ${names}؟`, { sub: 'يُقسَّم عملاؤه المفتوحون بالتساوي على الموظفين المختارين.', confirmLabel: 'توزيع', danger: false }))) return;
    setBusy(true); setNote(null);
    try {
      const out = await apiRequest<{ movedCount?: number; moved?: number }>('/distribution/redistribute', { method: 'POST', body: { fromUserId: r.id, toUserIds: targets } });
      setNote({ tone: 'good', text: `وُزِّع ${out.movedCount ?? out.moved ?? ''} من عملاء ${r.name}.` });
      setHanding(null); setTargets([]);
      onChanged();
    } catch (e) { setNote({ tone: 'bad', text: errText(e) }); } finally { setBusy(false); }
  }

  return (
    <section className="card ops-card">
      <h3>حمل العمل الحالي</h3>
      <p className="hint">عند غياب أحد الموظفين، وزِّع عملاءه المفتوحين على زملائه، أو أعِدهم إلى المخزون ليسحبهم غيره.</p>
      {error && <p className="hint" role="alert">{error}</p>}
      {note && <p className="hint" role="status" style={{ color: note.tone === 'good' ? 'var(--good)' : 'var(--critical)' }}>{note.text}</p>}
      {data && (
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>الموظف</th><th>{withAl(t.campaign)} الأساسية</th><th>يعمل الآن</th><th>سُحب اليوم</th><th>الإجمالي</th><th /></tr></thead>
            <tbody>
              {reps.length === 0 && <tr><td colSpan={6} className="hint">لا يوجد موظفو Call Center.</td></tr>}
              {reps.map((r) => (
                <Fragment key={r.id}>
                  <tr style={r.active ? undefined : { opacity: 0.55 }}>
                    <td>{r.name}{!r.active && <span className="hint"> (متوقف)</span>}</td>
                    <td className="hint">{r.primaryCampaignName ?? (r.primaryDoctorName ? `كل حملات ${r.primaryDoctorName}` : '—')}</td>
                    <td style={{ minWidth: 160 }}>
                      <b>{r.activeCount}</b>
                      <div style={{ height: 5, borderRadius: 3, background: 'var(--surface-3)', marginTop: 4 }}>
                        <div style={{ width: `${(r.activeCount / max) * 100}%`, height: '100%', borderRadius: 3, background: 'var(--brand)' }} />
                      </div>
                    </td>
                    <td>{r.todayCount}</td>
                    <td>{r.totalCount}</td>
                    <td className="nowrap">
                      {r.activeCount > 0 && (
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="btn" disabled={busy} onClick={() => { setHanding(handing === r.id ? null : r.id); setTargets([]); }}>توزيع عملائه</button>
                          <button type="button" className="btn" disabled={busy} onClick={() => back(r)}>إعادتهم إلى المخزون</button>
                        </span>
                      )}
                    </td>
                  </tr>
                  {handing === r.id && (
                    <tr>
                      <td colSpan={6} style={{ background: 'var(--surface-2)' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                          <span className="hint">التوزيع على:</span>
                          {reps.filter((x) => x.id !== r.id && x.active).map((x) => (
                            <label key={x.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                              <input type="checkbox" checked={targets.includes(x.id)} onChange={(e) => setTargets((v) => (e.target.checked ? [...v, x.id] : v.filter((id) => id !== x.id)))} />
                              {x.name}
                            </label>
                          ))}
                          <button type="button" className="btn primary" disabled={busy || !targets.length} onClick={() => hand(r)}>توزيع</button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * توزيع العملاء على الموظفين: each Setter's primary campaign and two backups, set right in the row (PUT /api/distribution/reps/:id/doctors),
 * with the last week's calls and bookings. A rep draws the leads of these campaigns, primary first. Linking is by campaign only.
 */
function LinksTable({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) {
  const t = useTerms();
  const { data, error, reload } = useLoad<Assignments>('/distribution/assignments');
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const campaigns = data?.campaigns ?? [];

  /**
   * Saves the rep's three campaigns. A slot still on an older whole-doctor link keeps it (its doctor is sent back, with no
   * campaign) until a campaign is picked for it.
   */
  async function save(rep: LinkRep, rank: Rank, campaignId: number | null) {
    const body: Record<string, number | null> = {};
    for (const r of RANKS) {
      const camp = r === rank ? campaignId : rep[campaignKey(r)] ?? null;
      body[campaignKey(r)] = camp;
      body[doctorKey(r)] = r !== rank && camp === null ? rep[doctorKey(r)] : null;
    }
    setSaving(rep.id); setMsg(null);
    try {
      const r = await apiRequest<{ warning: string | null }>(`/distribution/reps/${rep.id}/doctors`, { method: 'PUT', body });
      setMsg(r.warning ? { text: r.warning, bad: true } : { text: `حُفظ ربط ${rep.name}` });
      await reload(); onChanged();
    } catch (e) { setMsg({ text: errText(e), bad: true }); } finally { setSaving(null); }
  }

  /** The old "اقترح الربط من الأحجام": backup campaigns proposed from four weeks of volume, primaries untouched. */
  async function suggest() {
    setMsg(null);
    try {
      const changed = (await apiRequest<{ changes: { changed: boolean }[] }>('/distribution/links/suggest')).changes.filter((c) => c.changed).length;
      if (!changed) { setMsg({ text: 'الربط الحالي يطابق الاقتراح، لا تغيير' }); return; }
      if (!(await askConfirm('تطبيق الاقتراح؟', { sub: `سيغيّر الحملات الاحتياطية لـ${changed} موظف، دون تغيير الحملة الأساسية.`, confirmLabel: 'تطبيق', danger: false }))) return;
      await apiRequest('/distribution/links/apply', { method: 'POST', body: {} });
      setMsg({ text: `طُبّق الاقتراح على ${changed} موظف` });
      await reload(); onChanged();
    } catch (e) { setMsg({ text: errText(e), bad: true }); }
  }

  const label = (c: CampaignOpt) => `${c.name}${c.doctorName ? ` — ${c.doctorName}` : ` — عدة ${withoutAl(t.units)}`} (${c.waiting} في الانتظار)`;

  const select = (rep: LinkRep, rank: Rank, what: string) => {
    const campaignId = rep[campaignKey(rank)] ?? null;
    const wholeDoctor = campaignId === null ? rep[doctorKey(rank)] : null;
    // a linked campaign that left the list (its doctor switched off) still shows by name
    const gone = campaignId !== null && !campaigns.some((c) => c.id === campaignId);
    return (
      <Select
        value={campaignId !== null ? String(campaignId) : wholeDoctor ? `doc:${wholeDoctor}` : ''}
        disabled={!canEdit || saving === rep.id}
        aria-label={`${what} ${rep.name}`}
        onChange={(e) => { if (!e.target.value.startsWith('doc:')) save(rep, rank, e.target.value ? Number(e.target.value) : null); }}
      >
        <option value="">— {rank === 'primary' ? 'غير محددة' : 'بدون'} —</option>
        {wholeDoctor && <option value={`doc:${wholeDoctor}`}>كل حملات {rep[`${rank}DoctorName`] ?? t.unit} (ربط قديم، اختر حملة)</option>}
        {gone && <option value={String(campaignId)}>{rep[`${rank}CampaignName`] ?? `${t.campaign} ${campaignId}`} (متوقفة)</option>}
        {campaigns.map((c) => <option key={c.id} value={String(c.id)}>{label(c)}</option>)}
      </Select>
    );
  };

  return (
    <section className="card ops-card">
      <div className="ops-head">
        <h3>توزيع العملاء على الموظفين</h3>
        {canEdit && <button type="button" onClick={suggest}>اقترح الربط من الأحجام</button>}
      </div>
      <p className="hint">
        الربط ب{t.campaigns} فقط: يسحب كل موظف {t.leads} {withAl(t.campaign)} الأساسية أولًا، ثم الاحتياطية الأولى ثم الثانية عند نفادها. أرقام آخر {data?.windowDays ?? 7} أيام{data?.windowFrom ? ` (من ${data.windowFrom})` : ''} للعلم بس.
        من سُجّل له غياب أو إجازة اليوم لا يستلم ليدز.
      </p>
      {error && <p className="hint" role="alert">{error}</p>}
      {msg && <p className={`ops-msg${msg.bad ? ' bad' : ''}`} role="status">{msg.text}</p>}
      <div className="table-wrap">
        <table className="ops-table links-table">
          <thead><tr><th>الموظف</th><th>{withAl(t.campaign)} الأساسية</th><th>{withAl(t.campaign)} الاحتياطية ١</th><th>{withAl(t.campaign)} الاحتياطية ٢</th><th>مكالمات آخر {data?.windowDays ?? 7} أيام</th><th>حجوزات آخر {data?.windowDays ?? 7} أيام</th><th>عملاء اليوم</th></tr></thead>
          <tbody>
            {data && data.reps.length === 0 && <tr><td colSpan={7} className="hint">لا يوجد {t.reps} بعد، أضفهم من صفحة الحسابات.</td></tr>}
            {data?.reps.map((r) => (
              <tr key={r.id}>
                <td>{r.name}{r.away && <span className="pill warn" style={{ marginInlineStart: 6 }}>غايب</span>}</td>
                
                <td>{select(r, 'primary', `${withAl(t.campaign)} الأساسية`)}</td>
                <td>{select(r, 'secondary', 'الاحتياطية ١')}</td>
                <td>{select(r, 'tertiary', 'الاحتياطية ٢')}</td>
                <td>{r.recentCalls}</td><td>{r.recentBookings}</td><td>{r.leadsToday}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What waits unowned in each campaign and who can draw from it (GET /api/distribution/pool). */
function PoolTable({ version }: { version: number }) {
  const t = useTerms();
  const { data, error, reload } = useLoad<{ campaigns: PoolCampaign[] }>('/distribution/pool');
  useEffect(() => { if (version) reload(); }, [version, reload]);
  return (
    <section className="card ops-card">
      <h3>{t.pool} لكل {t.campaign}</h3>
      <p className="hint">«تُسحب» هو نفس العدد الذي يظهر للموظف في التطبيق. «منها متابعة لم ترد» ليدز اتُّصل بها ولم ترد، فرجعت آخر اليوم بلا مسؤول لتُسحب في اليوم التالي مع الجديد بتاريخ مكالماتها، حتى تنتهي أيام المتابعة.</p>
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>{withAl(t.campaign)}</th><th>{withAl(t.unit)}</th><th title="ما يظهر في التطبيق ويُسحب: الجديدة ومتابعات لم ترد">تُسحب</th><th title="جزء من «تُسحب»: اتُّصل بها ولم ترد، وتُسحب مرة أخرى بتاريخ مكالماتها">منها متابعة لم ترد</th><th>أقدم واحد</th><th>الموظفين المربوطين</th></tr></thead>
            <tbody>
              {data.campaigns.length === 0 && <tr><td colSpan={6} className="hint">لا يوجد {t.campaigns}.</td></tr>}
              {data.campaigns.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td className="hint">{d.doctorName ?? `عدة ${withoutAl(t.units)}`}</td>
                  <td><b style={{ color: d.unowned && d.linkedReps.length === 0 ? 'var(--critical)' : undefined }}>{d.unowned}</b></td>
                  <td className="hint">{d.returned ? d.returned : 0}</td>
                  <td className="hint">{d.unowned ? formatDate(d.oldestCreatedAt) : '—'}</td>
                  <td>{d.linkedReps.length ? d.linkedReps.map((r) => r.name).join('، ') : <span style={{ color: d.unowned ? 'var(--critical)' : 'var(--text-muted)' }}>لا أحد مرتبط، اربط موظفًا من الجدول أعلاه</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** التوزيع والربط: the rep ↔ campaign links (edited in place) and each campaign's waiting pool. */
export function PoolView({ canEdit = true }: { canEdit?: boolean }) {
  const [version, setVersion] = useState(0);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <LinksTable canEdit={canEdit} onChanged={() => setVersion((v) => v + 1)} />
      <PoolTable version={version} />
    </div>
  );
}

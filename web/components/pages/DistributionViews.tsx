'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { formatDate } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import { useTerms } from '../shell/TermsProvider';
import { withAl, withoutAl } from '../../lib/terms';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';
import { askConfirm } from '../ui/ConfirmHost';

interface WorkRep { id: string; name: string; active: boolean; primaryDoctorName: string | null; primaryCampaignName?: string | null; activeCount: number; todayCount: number; totalCount: number }
interface PoolCampaign { id: number; name: string; doctorName: string | null; unowned: number; oldestCreatedAt: string | null; linkedReps: { id: string; name: string; rank: string }[] }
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

/** حمل الشغل: the backlog per rep on a day, then each rep's open leads, today's claims and total (GET /api/distribution/workload). */
export function WorkloadView() {
  const t = useTerms();
  const { data, error } = useLoad<{ reps: WorkRep[] }>('/distribution/workload');
  const max = Math.max(1, ...(data?.reps ?? []).map((r) => r.activeCount));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <BacklogTable />
      <section className="card ops-card">
        <h3>حمل العمل الحالي</h3>
        {error && <p className="hint" role="alert">{error}</p>}
        {data && (
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>الموظف</th><th>{withAl(t.campaign)} الأساسية</th><th>يعمل الآن</th><th>سُحب اليوم</th><th>الإجمالي</th></tr></thead>
              <tbody>
                {data.reps.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد موظفو Call Center.</td></tr>}
                {data.reps.map((r) => (
                  <tr key={r.id} style={r.active ? undefined : { opacity: 0.55 }}>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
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
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>{withAl(t.campaign)}</th><th>{withAl(t.unit)}</th><th>مستني توزيع</th><th>أقدم واحد</th><th>الموظفين المربوطين</th></tr></thead>
            <tbody>
              {data.campaigns.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد {t.campaigns}.</td></tr>}
              {data.campaigns.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td className="hint">{d.doctorName ?? `عدة ${withoutAl(t.units)}`}</td>
                  <td><b style={{ color: d.unowned && d.linkedReps.length === 0 ? 'var(--critical)' : undefined }}>{d.unowned}</b></td>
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

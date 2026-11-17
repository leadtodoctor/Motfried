'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { formatDate } from '../../lib/billing';
import { apiRequest } from '../../lib/http';
import type { Team } from '../../lib/types';

interface WorkRep { id: string; name: string; active: boolean; primaryDoctorName: string | null; activeCount: number; todayCount: number; totalCount: number }
interface PoolDoctor { id: number; name: string; unowned: number; oldestCreatedAt: string | null; linkedReps: { id: string; name: string; rank: string }[] }
interface CountRep { id: string; name: string; teamId: number | null; scheduled: number; bookings: number; untouched: number; secondDay: number; attendance?: number; examined?: number; total: number }
interface Counts { date: string; reps: CountRep[]; totals: Omit<CountRep, 'id' | 'name' | 'teamId'> }
interface LinkRep {
  id: string; name: string; teamId: number | null;
  primaryDoctorId: number | null; secondaryDoctorId: number | null; tertiaryDoctorId: number | null;
  recentCalls: number; recentBookings: number; leadsToday: number; away: boolean;
}
interface Assignments { day: string; windowDays: number; windowFrom?: string; reps: LinkRep[] }
interface DoctorOpt { id: number; name: string; team_id: number | null; active: boolean }
type Slot = 'primaryDoctorId' | 'secondaryDoctorId' | 'tertiaryDoctorId';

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

/** Team id → its name, for the "المجموعة" column. */
function useTeams() {
  const [teams, setTeams] = useState<Map<number, string>>(new Map());
  useEffect(() => { apiRequest<Team[]>('/teams').then((t) => setTeams(new Map(t.map((x) => [x.id, x.name])))).catch(() => {}); }, []);
  return (id: number | null) => (id == null ? '—' : teams.get(id) ?? '—');
}

const Warn = ({ n }: { n: number }) => (n > 0 ? <span className="pill warn">{n}</span> : <>0</>);

/** الشغل المستني: what each rep still owes on a day, the app's own tabs counted per rep (GET /api/followups/counts). */
function BacklogTable() {
  const [date, setDate] = useState(cairoToday());
  const { data, error } = useLoad<Counts>(`/followups/counts?date=${date}`);
  const team = useTeams();
  const reps = useMemo(() => [...(data?.reps ?? [])].sort((a, b) => b.total - a.total), [data]);
  return (
    <section className="card ops-card">
      <div className="ops-head">
        <h3>الشغل المستني</h3>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="اليوم" />
      </div>
      <p className="hint">نفس التبويبات اللي السيلز شايفها في التطبيق. «متابعة لاحقة» و«الحجوزات» بيتحسبوا في اليوم المختار نفسه، و«محدش كلمها» حالة لحد اليوم ده. اللي عنده رقم في «محدش كلمها» هو اللي محتاج تلحقه.</p>
      {error && <p className="hint" role="alert">{error}</p>}
      <div className="table-wrap">
        <table className="ops-table">
          <thead><tr><th>السيلز</th><th>المجموعة</th><th>متابعة لاحقة</th><th>الحجوزات</th><th>محدش كلمها</th><th>عدّى ميعادها</th><th>تم الكشف</th><th>الإجمالي</th></tr></thead>
          <tbody>
            {data && reps.length === 0 && <tr><td colSpan={8} className="hint">مفيش سيلز.</td></tr>}
            {reps.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{team(r.teamId)}</td><td>{r.scheduled}</td><td>{r.bookings}</td>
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
  const { data, error } = useLoad<{ reps: WorkRep[] }>('/distribution/workload');
  const max = Math.max(1, ...(data?.reps ?? []).map((r) => r.activeCount));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <BacklogTable />
      <section className="card ops-card">
        <h3>حمل الشغل الحالي</h3>
        {error && <p className="hint" role="alert">{error}</p>}
        {data && (
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>الموظف</th><th>الدكتور الأساسي</th><th>شغال الآن</th><th>سُحب اليوم</th><th>الإجمالي</th></tr></thead>
              <tbody>
                {data.reps.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد callcenter.</td></tr>}
                {data.reps.map((r) => (
                  <tr key={r.id} style={r.active ? undefined : { opacity: 0.55 }}>
                    <td>{r.name}{!r.active && <span className="hint"> (موقوف)</span>}</td>
                    <td className="hint">{r.primaryDoctorName ?? '—'}</td>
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
 * توزيع العملاء على الموظفين: each callcenter's primary doctor and two backups, set right in the row (PUT /api/distribution/reps/:id/doctors),
 * with the last week's calls and bookings. A rep draws the leads of these doctors, primary first.
 */
function LinksTable({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) {
  const { data, error, reload } = useLoad<Assignments>('/distribution/assignments');
  const [doctors, setDoctors] = useState<DoctorOpt[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const team = useTeams();
  useEffect(() => { apiRequest<DoctorOpt[]>('/doctors?active=true').then(setDoctors).catch(() => setDoctors([])); }, []);

  // A doctor of another team never fits; a company without teams links anyone to anyone (the API checks the same).
  const optionsFor = (rep: LinkRep) => doctors.filter((d) => d.active && (d.team_id == null || rep.teamId == null || d.team_id === rep.teamId));

  async function setSlot(rep: LinkRep, slot: Slot, value: string) {
    const next = { primaryDoctorId: rep.primaryDoctorId, secondaryDoctorId: rep.secondaryDoctorId, tertiaryDoctorId: rep.tertiaryDoctorId, [slot]: value ? Number(value) : null };
    setSaving(rep.id); setMsg(null);
    try {
      const r = await apiRequest<{ warning: string | null }>(`/distribution/reps/${rep.id}/doctors`, { method: 'PUT', body: next });
      setMsg(r.warning ? { text: r.warning, bad: true } : { text: `اتحفظ ربط ${rep.name}` });
      await reload(); onChanged();
    } catch (e) { setMsg({ text: errText(e), bad: true }); } finally { setSaving(null); }
  }

  /** The old "اقترح الربط من الأحجام": backups proposed from four weeks of volume, per team, primaries untouched. */
  async function suggest() {
    const teams = [...new Set((data?.reps ?? []).map((r) => r.teamId).filter((t): t is number => t != null))];
    if (!teams.length) { setMsg({ text: 'الاقتراح بيشتغل جوه كل مجموعة - حط الموظفين والدكاترة في مجموعات الأول', bad: true }); return; }
    setMsg(null);
    try {
      let changed = 0;
      for (const t of teams) changed += (await apiRequest<{ changes: { changed: boolean }[] }>(`/distribution/links/suggest?teamId=${t}`)).changes.filter((c) => c.changed).length;
      if (!changed) { setMsg({ text: 'الربط الحالي هو نفس الاقتراح - مفيش تغيير' }); return; }
      if (!window.confirm(`الاقتراح هيغيّر الاحتياطي لـ ${changed} موظف (الأساسي مش هيتغير). تطبّقه؟`)) return;
      for (const t of teams) await apiRequest('/distribution/links/apply', { method: 'POST', body: { teamId: t } });
      setMsg({ text: `اتطبق الاقتراح على ${changed} موظف` });
      await reload(); onChanged();
    } catch (e) { setMsg({ text: errText(e), bad: true }); }
  }

  const select = (rep: LinkRep, slot: Slot, empty: string) => (
    <select
      value={rep[slot] ?? ''} disabled={!canEdit || saving === rep.id} aria-label={`${empty} ${rep.name}`}
      onChange={(e) => setSlot(rep, slot, e.target.value)}
    >
      <option value="">— {slot === 'primaryDoctorId' ? 'مش محدد' : 'بدون'} —</option>
      {optionsFor(rep).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  );

  return (
    <section className="card ops-card">
      <div className="ops-head">
        <h3>توزيع العملاء على الموظفين</h3>
        {canEdit && <button type="button" onClick={suggest}>اقترح الربط من الأحجام</button>}
      </div>
      <p className="hint">
        كل موظف بيسحب ليدز الدكتور الأساسي بتاعه الأول، ولو خلصت يسحب من الاحتياطي. أرقام آخر {data?.windowDays ?? 7} أيام{data?.windowFrom ? ` (من ${data.windowFrom})` : ''} للعلم بس.
        اللي متسجل غياب أو إجازة النهارده مابياخدش ليدز.
      </p>
      {error && <p className="hint" role="alert">{error}</p>}
      {msg && <p className={`ops-msg${msg.bad ? ' bad' : ''}`} role="status">{msg.text}</p>}
      <div className="table-wrap">
        <table className="ops-table links-table">
          <thead><tr><th>الموظف</th><th>المجموعة</th><th>الدكتور الأساسي</th><th>الدكتور الاحتياطي ١</th><th>الدكتور الاحتياطي ٢</th><th>مكالمات آخر {data?.windowDays ?? 7} أيام</th><th>حجوزات آخر {data?.windowDays ?? 7} أيام</th><th>عملاء النهارده</th></tr></thead>
          <tbody>
            {data && data.reps.length === 0 && <tr><td colSpan={8} className="hint">مفيش callcenter لسه - ضيفهم من صفحة الحسابات.</td></tr>}
            {data?.reps.map((r) => (
              <tr key={r.id}>
                <td>{r.name}{r.away && <span className="pill warn" style={{ marginInlineStart: 6 }}>غايب</span>}</td>
                <td>{team(r.teamId)}</td>
                <td>{select(r, 'primaryDoctorId', 'الدكتور الأساسي')}</td>
                <td>{select(r, 'secondaryDoctorId', 'الاحتياطي ١')}</td>
                <td>{select(r, 'tertiaryDoctorId', 'الاحتياطي ٢')}</td>
                <td>{r.recentCalls}</td><td>{r.recentBookings}</td><td>{r.leadsToday}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What waits unowned in each doctor's pool and who can draw from it (GET /api/distribution/pool). */
function PoolTable({ version }: { version: number }) {
  const { data, error, reload } = useLoad<{ doctors: PoolDoctor[] }>('/distribution/pool');
  useEffect(() => { if (version) reload(); }, [version, reload]);
  return (
    <section className="card ops-card">
      <h3>المخزن لكل دكتور</h3>
      {error && <p className="hint" role="alert">{error}</p>}
      {data && (
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>الدكتور</th><th>مستني توزيع</th><th>أقدم واحد</th><th>الموظفين المربوطين</th></tr></thead>
            <tbody>
              {data.doctors.length === 0 && <tr><td colSpan={4} className="hint">لا يوجد أطباء.</td></tr>}
              {data.doctors.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td><b style={{ color: d.unowned && d.linkedReps.length === 0 ? 'var(--critical)' : undefined }}>{d.unowned}</b></td>
                  <td className="hint">{d.unowned ? formatDate(d.oldestCreatedAt) : '—'}</td>
                  <td>{d.linkedReps.length ? d.linkedReps.map((r) => r.name).join('، ') : <span style={{ color: d.unowned ? 'var(--critical)' : 'var(--text-muted)' }}>لا أحد مربوط - اربط موظف من الجدول اللي فوق</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** التوزيع والربط: the rep ↔ doctor links (edited in place) and each doctor's waiting pool. */
export function PoolView({ canEdit = true }: { canEdit?: boolean }) {
  const [version, setVersion] = useState(0);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <LinksTable canEdit={canEdit} onChanged={() => setVersion((v) => v + 1)} />
      <PoolTable version={version} />
    </div>
  );
}

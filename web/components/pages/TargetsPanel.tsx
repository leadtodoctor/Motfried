'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { askConfirm } from '../ui/ConfirmHost';

interface TargetRow { id: string; name: string; callsTarget: number | null; minutesTarget: number | null; todayCalls: number; todayMinutes: number }
interface Badge { status: string; reason: string | null; source?: string; callsTarget: number | null; minutesTarget: number | null; calls: number; minutes: number }
interface BadgeRow { id: string; name: string; badge: Badge }

const BADGE: Record<string, { label: string; cls: string }> = {
  good: { label: 'ممتاز', cls: 'good' }, bad: { label: 'يحتاج تحسينًا', cls: 'bad' }, exempt: { label: 'معفى', cls: 'muted' }, pending: { label: 'قيد التنفيذ', cls: 'warn' },
};
const num = (v: string) => (v.trim() === '' ? null : Number(v));
const valid = (v: string, max: number) => v.trim() === '' || (/^\d+$/.test(v.trim()) && Number(v) <= max);

/** One rep's target row: calls and talk minutes a day, saved on its own (PUT /performance/targets/:id). */
function Row({ r, canEdit, onSaved }: { r: TargetRow; canEdit: boolean; onSaved: (msg: string) => void }) {
  const [calls, setCalls] = useState(r.callsTarget == null ? '' : String(r.callsTarget));
  const [minutes, setMinutes] = useState(r.minutesTarget == null ? '' : String(r.minutesTarget));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setCalls(r.callsTarget == null ? '' : String(r.callsTarget)); setMinutes(r.minutesTarget == null ? '' : String(r.minutesTarget)); }, [r.callsTarget, r.minutesTarget]);
  const dirty = calls !== (r.callsTarget == null ? '' : String(r.callsTarget)) || minutes !== (r.minutesTarget == null ? '' : String(r.minutesTarget));
  const ok = valid(calls, 1000) && valid(minutes, 1440);
  async function save() {
    setBusy(true); setError('');
    try {
      await apiRequest(`/performance/targets/${r.id}`, { method: 'PUT', body: { callsTarget: num(calls), minutesTarget: num(minutes) } });
      onSaved(`حُفظ هدف ${r.name}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر الحفظ'); } finally { setBusy(false); }
  }
  const pct = (got: number, target: number | null) => (target ? Math.min(100, Math.round((got / target) * 100)) : null);
  const p = pct(r.todayCalls, r.callsTarget);
  return (
    <tr>
      <td>{r.name}</td>
      <td><input className="tg-input" inputMode="numeric" aria-label={`هدف المكالمات لـ ${r.name}`} value={calls} disabled={!canEdit} placeholder="بدون" onChange={(e) => setCalls(e.target.value)} /></td>
      <td><input className="tg-input" inputMode="numeric" aria-label={`هدف الدقائق لـ ${r.name}`} value={minutes} disabled={!canEdit} placeholder="بدون" onChange={(e) => setMinutes(e.target.value)} /></td>
      <td className="nowrap">
        {r.todayCalls} مكالمة · {r.todayMinutes} دقيقة
        {p != null && <span className="tg-bar" aria-hidden="true"><i style={{ width: `${p}%` }} /></span>}
      </td>
      <td className="nowrap">
        {canEdit && <button type="button" className={dirty ? 'primary' : undefined} disabled={!dirty || !ok || busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>}
        {(error || !ok) && <div className="ops-msg bad" role="alert">{error || 'أدخل رقمًا صحيحًا'}</div>}
      </td>
    </tr>
  );
}

/** The override dialog: set a day's badge by hand, with the reason the rep will see. */
function OverrideDialog({ row, date, onClose, onSaved }: { row: BadgeRow; date: string; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(row.badge.source === 'override' ? row.badge.status : 'exempt');
  const [reason, setReason] = useState(row.badge.source === 'override' ? row.badge.reason ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!reason.trim()) { setError('اكتب سبب التعديل'); return; }
    setBusy(true); setError('');
    try {
      await apiRequest(`/performance/badges/${row.id}/override`, { method: 'POST', body: { date, status, reason: reason.trim() } });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'تعذّر الحفظ'); } finally { setBusy(false); }
  }
  return (
    <div className="ops-dialog-back" role="presentation" onClick={onClose}>
      <div className="card ops-dialog" role="dialog" aria-modal="true" aria-label={`تعديل شارة ${row.name}`} onClick={(e) => e.stopPropagation()}>
        <h3>تعديل شارة {row.name}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{date} — الشارة المحسوبة: {BADGE[row.badge.status]?.label ?? row.badge.status}{row.badge.reason ? ` (${row.badge.reason})` : ''}</p>
        <label className="ops-field"><span>الشارة</span>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="good">ممتاز</option><option value="bad">يحتاج تحسينًا</option><option value="exempt">معفى</option>
          </Select>
        </label>
        <label className="ops-field"><span>السبب</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="مثال: عطل في الخط طوال اليوم" /></label>
        {error && <p className="ops-msg bad" role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" className="primary" onClick={save} disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button type="button" onClick={onClose} disabled={busy}>إلغاء</button>
        </div>
      </div>
    </div>
  );
}

/**
 * الأهداف اليومية والشارات: each rep's daily target (calls, minutes), one target for everyone at once, and the day's badges
 * with a manual override and its reason (backend features/performance).
 */
export function TargetsPanel({ date, canEdit }: { date: string; canEdit: boolean }) {
  const [rows, setRows] = useState<TargetRow[] | null>(null);
  const [badges, setBadges] = useState<BadgeRow[] | null>(null);
  const [allCalls, setAllCalls] = useState('');
  const [allMinutes, setAllMinutes] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<BadgeRow | null>(null);

  const load = useCallback(async () => {
    apiRequest<{ reps: TargetRow[] }>('/performance/targets').then((r) => setRows(r.reps)).catch((e) => { setRows([]); setMsg({ ok: false, text: e instanceof Error ? e.message : 'تعذّر تحميل الأهداف' }); });
    apiRequest<{ reps: BadgeRow[] }>(`/performance/badges?date=${date}`).then((r) => setBadges(r.reps)).catch(() => setBadges(null));
  }, [date]);
  useEffect(() => { void load(); }, [load]);

  async function applyAll() {
    if (!valid(allCalls, 1000) || !valid(allMinutes, 1440) || (allCalls.trim() === '' && allMinutes.trim() === '')) { setMsg({ ok: false, text: 'أدخل عدد المكالمات أو الدقائق' }); return; }
    if (!(await askConfirm('تطبيق الهدف على كل الموظفين؟', { sub: 'سيحل محل أهدافهم الحالية.', confirmLabel: 'تطبيق', danger: false }))) return;
    setBusy(true); setMsg(null);
    try {
      await apiRequest('/performance/targets', { method: 'PUT', body: { callsTarget: num(allCalls), minutesTarget: num(allMinutes) } });
      setMsg({ ok: true, text: 'طُبّق الهدف على الجميع' }); setAllCalls(''); setAllMinutes(''); await load();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'تعذّر الحفظ' }); } finally { setBusy(false); }
  }
  async function clear(row: BadgeRow) {
    if (!(await askConfirm(`إلغاء تعديل شارة ${row.name} ليوم ${date}؟`, { sub: 'ستعود الشارة المحسوبة تلقائيًا.', confirmLabel: 'إلغاء التعديل' }))) return;
    try { await apiRequest(`/performance/badges/${row.id}/override?date=${date}`, { method: 'DELETE' }); await load(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'تعذّر الإلغاء' }); }
  }

  return (
    <>
      <section className="card ops-card">
        <div className="ops-head"><h3>الأهداف اليومية</h3></div>
        <p className="hint">
          هدف كل موظف في اليوم: عدد المكالمات، أو دقائق المكالمات، أو الاثنان معًا. يحصل الموظف على شارة «ممتاز» عندما يبلغ الهدف،
          و«يحتاج تحسينًا» إن انتهى اليوم دون بلوغه. اترك الخانة فارغة لإلغاء الهدف.
        </p>
        {canEdit && (
          <div className="tg-all">
            <b>هدف واحد للجميع</b>
            <label className="ops-field"><span>مكالمات</span><input className="tg-input" inputMode="numeric" value={allCalls} onChange={(e) => setAllCalls(e.target.value)} placeholder="مثال: 60" /></label>
            <label className="ops-field"><span>دقائق</span><input className="tg-input" inputMode="numeric" value={allMinutes} onChange={(e) => setAllMinutes(e.target.value)} placeholder="مثال: 90" /></label>
            <button type="button" className="primary" onClick={applyAll} disabled={busy}>{busy ? 'جارٍ التطبيق…' : 'تطبيق على الجميع'}</button>
          </div>
        )}
        {msg && <p className={`ops-msg ${msg.ok ? 'good' : 'bad'}`} role="status">{msg.text}</p>}
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>الموظف</th><th>هدف المكالمات</th><th>هدف الدقائق</th><th>إنجاز اليوم</th><th /></tr></thead>
            <tbody>
              {rows?.map((r) => <Row key={r.id} r={r} canEdit={canEdit} onSaved={(text) => { setMsg({ ok: true, text }); void load(); }} />)}
              {rows && rows.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد موظفون.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {badges && (
        <section className="card ops-card">
          <div className="ops-head"><h3>شارات يوم {date}</h3></div>
          <p className="hint">الشارة تُحسب تلقائيًا من الهدف والإجازات والحضور. يمكنك تعديل شارة يوم بعينه مع كتابة السبب، ويظهر السبب للموظف في التطبيق.</p>
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>الموظف</th><th>الشارة</th><th>الإنجاز</th><th>السبب</th><th /></tr></thead>
              <tbody>
                {badges.map((b) => {
                  const s = BADGE[b.badge.status] ?? { label: b.badge.status, cls: 'muted' };
                  const manual = b.badge.source === 'override';
                  return (
                    <tr key={b.id}>
                      <td>{b.name}</td>
                      <td className="nowrap"><span className={`pill ${s.cls}`}>{s.label}</span>{manual && <span className="pill muted" style={{ marginInlineStart: 6 }}>معدّلة يدويًا</span>}</td>
                      <td className="nowrap">{b.badge.calls} مكالمة · {b.badge.minutes} دقيقة</td>
                      <td>{b.badge.reason ?? '—'}</td>
                      <td className="nowrap">
                        {canEdit && <button type="button" onClick={() => setEditing(b)}>عدّل</button>}
                        {canEdit && manual && <button type="button" style={{ marginInlineStart: 6 }} onClick={() => clear(b)}>إلغاء التعديل</button>}
                      </td>
                    </tr>
                  );
                })}
                {badges.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد موظفون.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {editing && <OverrideDialog row={editing} date={date} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { cairoToday } from '../../lib/bookings';
import { apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';
import { TargetsPanel } from './TargetsPanel';
import { askConfirm } from '../ui/ConfirmHost';

interface Rec { kind: string; fromTime: string | null; toTime: string | null; approved: boolean; note: string | null }
interface Rep {
  id: string; name: string; teamId: number | null; events: number; firstAt: string | null; lastAt: string | null; present: boolean;
  activeWorkSeconds: number | null; noWorkPresses?: string[]; record: Rec | null;
  /** Seconds on the phone from the app's call log: ring + talk, talk alone, ring alone, calls placed / received. */
  lineSeconds?: number | null; talkSeconds?: number | null; ringSeconds?: number | null; outgoingLineSeconds?: number | null; incomingLineSeconds?: number | null;
}
interface Day { date: string; weeklyOff: boolean; noWorkRequired?: number; reps: Rep[] }
interface MonthRep { id: string; name: string; teamId: number | null; workedDays: number; absent: number; leave: number; permission: number; weeklyOff: number; noWorkDays: number; goodBadges: number; badBadges: number }

const KIND: Record<string, string> = { absent: 'غايب', leave: 'إجازة', permission: 'إذن', late: 'تأخير' };
/** "2026-11-17 12:18:00" (Cairo wall time) → "12:18 م". */
function clock(s: string | null) {
  if (!s) return '—';
  const [h, m] = s.slice(11, 16).split(':').map(Number);
  if (Number.isNaN(h)) return '—';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}
function duration(s: number | null) {
  if (!s) return '—';
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return [h ? `${h}س` : '', m ? `${m}د` : '', sec ? `${sec}ث` : ''].filter(Boolean).join(' ') || '—';
}
const recordLabel = (r: Rec) => `${KIND[r.kind] ?? r.kind}${r.fromTime && r.toTime ? ` (${r.fromTime} - ${r.toTime})` : ''}${r.note ? ` — ${r.note}` : ''}`;

function Status({ rep, day }: { rep: Rep; day: Day }) {
  const today = cairoToday();
  if (rep.present) return <span className="pill good">حاضر</span>;
  if (rep.record && rep.record.kind !== 'permission') return <span className="pill warn">{KIND[rep.record.kind] ?? rep.record.kind}</span>;
  if (day.weeklyOff) return <span className="pill muted">إجازة أسبوعية</span>;
  if (day.date > today) return <span className="pill muted">لم يأتِ بعد</span>;
  if (day.date === today) return <span className="pill muted">لا نشاط بعد</span>; // red at nine in the morning would call everyone absent
  return <span className="pill bad">لا نشاط</span>;
}

/** The record dialog: absent, leave, or a permission for part of the day, with a note. */
function RecordDialog({ rep, date, onClose, onSaved }: { rep: Rep; date: string; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState(rep.record?.kind && rep.record.kind !== 'late' ? rep.record.kind : 'absent');
  const [from, setFrom] = useState(rep.record?.fromTime ?? '');
  const [to, setTo] = useState(rep.record?.toTime ?? '');
  const [note, setNote] = useState(rep.record?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true); setError(null);
    try {
      await apiRequest('/performance/attendance', { method: 'POST', body: { userId: rep.id, date, kind, note, ...(kind === 'permission' ? { fromTime: from, toTime: to } : {}) } });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'حدث خطأ'); } finally { setBusy(false); }
  }
  return (
    <div className="ops-dialog-back" role="presentation" onClick={onClose}>
      <div className="card ops-dialog" role="dialog" aria-modal="true" aria-label={`تسجيل لـ ${rep.name}`} onClick={(e) => e.stopPropagation()}>
        <h3>تسجيل لـ {rep.name}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{date}</p>
        <label className="ops-field"><span>النوع</span>
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="absent">غايب</option><option value="leave">إجازة</option><option value="permission">إذن (جزء من اليوم)</option>
          </Select>
        </label>
        {kind === 'permission' && (
          <div style={{ display: 'flex', gap: 10 }}>
            <label className="ops-field"><span>من</span><input type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="ops-field"><span>إلى</span><input type="time" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        )}
        <label className="ops-field"><span>ملاحظة</span><input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="ops-msg bad" role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" className="primary" onClick={save} disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button type="button" onClick={onClose} disabled={busy}>إلغاء</button>
        </div>
      </div>
    </div>
  );
}

/** الحضور والغياب: a day of observed activity beside what the manager recorded (GET/POST/DELETE /api/performance/attendance), then the month. */
export function AttendanceView({ canEdit }: { canEdit: boolean }) {
  const [date, setDate] = useState(cairoToday());
  const [data, setData] = useState<Day | null>(null);
  const [month, setMonth] = useState<MonthRep[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Rep | null>(null);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await apiRequest<Day>(`/performance/attendance?date=${date}`)); } catch (e) { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); }
    apiRequest<{ reps: MonthRep[] }>(`/performance/attendance/summary?month=${date.slice(0, 7)}`).then((r) => setMonth(r.reps)).catch(() => setMonth(null));
  }, [date]);
  useEffect(() => { load(); }, [load]);

  async function remove(rep: Rep) {
    if (!(await askConfirm(`حذف تسجيل ${rep.name} ليوم ${date}؟`, { confirmLabel: 'حذف' }))) return;
    try { await apiRequest(`/performance/attendance?userId=${rep.id}&date=${date}`, { method: 'DELETE' }); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'حدث خطأ'); }
  }

  const required = data?.noWorkRequired ?? 5;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="card ops-card">
        <div className="ops-head">
          <h3>الحضور والغياب</h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <DateField value={date} onChange={setDate} aria-label="اليوم" />
            {canEdit && data && data.reps.length > 0 && (
              picking ? (
                <Select autoFocus aria-label="اختار الموظف" defaultValue="" onChange={(e) => { const r = data.reps.find((x) => x.id === e.target.value); setPicking(false); if (r) setEditing(r); }} onBlur={() => setPicking(false)}>
                  <option value="" disabled>اختار الموظف…</option>
                  {data.reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
              ) : <button type="button" onClick={() => setPicking(true)}>+ سجّل غياب أو إذن</button>
            )}
            {data?.weeklyOff && <span className="pill muted">إجازة أسبوعية</span>}
          </div>
        </div>
        <p className="hint">
          يُحسب الحضور تلقائيًا من أول وآخر نشاط للموظف في اليوم (بتوقيت القاهرة): سحب ليدز، مكالمة، حجز، تذكير، متابعة، رسالة واتساب أو تقرير اليوم.
          تُسجَّل الغيابات والإجازات والأذونات يدويًا فقط.
          أعمدة الوقت مأخوذة من سجل مكالمات خط العمل على هاتف الموظف (بالساعات والدقائق والثواني): الرنين يشمل المكالمات الفائتة والتي لم يُرَدّ عليها.
        </p>
        {error && <p className="ops-msg bad" role="alert">{error}</p>}
        <div className="table-wrap">
          <table className="ops-table">
            <thead><tr><th>الموظف</th><th>الحالة</th><th>أول نشاط</th><th>آخر نشاط</th><th>عدد الحركات</th><th title="كل مكالمة صادرة أو واردة من بدء الرنين حتى انتهائها، مع فترات الانتظار بين المكالمات التي لا تتجاوز 15 دقيقة">ساعات العمل الفعلية</th><th title="الرنين والمحادثة في كل المكالمات، والمكالمات المتداخلة تُحسب مرة واحدة">الوقت على الخط</th><th>مدة المحادثة</th><th>مدة الرنين</th><th>صادرة / واردة</th><th>بلا عمل</th><th>المسجّل</th><th /></tr></thead>
            <tbody>
              {data?.reps.map((r) => {
                const presses = r.noWorkPresses ?? [];
                const contradiction = r.present && r.record && r.record.kind !== 'permission'; // recorded away yet seen working
                return (
                  <tr key={r.id} className={contradiction ? 'warn-row' : undefined}>
                    <td>{r.name}</td>
                    <td><Status rep={r} day={data} /></td>
                    <td className="nowrap">{clock(r.firstAt)}</td>
                    <td className="nowrap">{clock(r.lastAt)}</td>
                    <td>{r.events}</td>
                    <td className="nowrap">{duration(r.activeWorkSeconds)}</td>
                    <td className="nowrap">{duration(r.lineSeconds ?? null)}</td>
                    <td className="nowrap">{duration(r.talkSeconds ?? null)}</td>
                    <td className="nowrap">{duration(r.ringSeconds ?? null)}</td>
                    <td className="nowrap">{r.lineSeconds ? `${duration(r.outgoingLineSeconds ?? null)} / ${duration(r.incomingLineSeconds ?? null)}` : '—'}</td>
                    <td title={presses.map((p) => clock(p)).join(' · ')}>
                      {presses.length ? <span className={`pill ${presses.length >= required ? 'good' : 'warn'}`}>{presses.length} / {required}</span> : '—'}
                    </td>
                    <td>{r.record ? recordLabel(r.record) : '—'}</td>
                    <td className="nowrap">
                      {canEdit && <button type="button" onClick={() => setEditing(r)}>{r.record ? 'عدّل' : 'سجّل'}</button>}
                      {canEdit && r.record && <button type="button" className="icon-only" style={{ marginInlineStart: 6 }} aria-label="امسح التسجيل" title="امسح التسجيل" onClick={() => remove(r)}><span className="material-symbols-outlined">delete</span></button>}
                    </td>
                  </tr>
                );
              })}
              {data && data.reps.length === 0 && <tr><td colSpan={13} className="hint">لا يوجد موظفون.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <TargetsPanel date={date} canEdit={canEdit} />

      {month && (
        <section className="card ops-card">
          <h3>ملخص الشهر ({date.slice(0, 7)})</h3>
          <div className="table-wrap">
            <table className="ops-table">
              <thead><tr><th>الموظف</th><th>أيام العمل</th><th>غياب</th><th>إجازة</th><th>أذونات</th><th>إجازة أسبوعية</th><th>أيام بلا عمل</th><th>ممتاز</th><th>يحتاج تحسينًا</th></tr></thead>
              <tbody>
                {month.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td><td><b>{r.workedDays}</b></td>
                    <td>{r.absent ? <span className="pill bad">{r.absent}</span> : 0}</td><td>{r.leave}</td><td>{r.permission}</td><td>{r.weeklyOff}</td><td>{r.noWorkDays}</td>
                    <td>{r.goodBadges ? <span className="pill good">{r.goodBadges}</span> : 0}</td><td>{r.badBadges ? <span className="pill bad">{r.badBadges}</span> : 0}</td>
                  </tr>
                ))}
                {month.length === 0 && <tr><td colSpan={13} className="hint">لا يوجد موظفون.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && <RecordDialog rep={editing} date={date} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

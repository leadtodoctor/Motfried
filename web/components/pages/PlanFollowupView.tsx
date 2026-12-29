'use client';

import { useTerms } from '../shell/TermsProvider';
import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest } from '../../lib/http';
import { cairoTodayDate, DateField, iso, longDate, parseIso } from '../ui/DatePicker';
import { ModalShell } from '../ui/ModalShell';
import { Select } from '../ui/Select';
import { useToasts } from '../ui/useToasts';
import { PlanLeadSearch } from './PlanLeadStarter';

interface PlanCase {
  caseId: number; caseName: string | null; leadName?: string | null; phone: string | null; leadId: number | null; state: string; due: boolean;
  visitDay: string | null; daysSinceVisit: number | null; nextOn: string | null; tries: number; maxTries: number; followups: number;
  ownerName?: string | null; doctorName?: string | null; clinicName?: string | null; campaignName?: string | null; closedReasonLabel: string | null;
  planStartedOn?: string | null; lastOutcomeLabel?: string | null; lastAt?: string | null;
  daysSinceContact?: number | null; stale?: boolean; staleAfterDays?: number; reminded?: boolean; remindedAt?: string | null;
  notes?: { note: string; byName: string | null; at: string | null; outcomeLabel: string | null }[];
}
interface Resp {
  cases: PlanCase[];
  summary: { examined: number; started: number; startedAfterFollowup: number; pending: number; due: number; unowned: number; closed: number };
  reps?: { id: string; name: string }[];
  rules?: { maxTries: number; staleAfterDays?: number };
}
interface Opt { id: number; name: string; doctorId?: number | null }

const STATES: [string, string][] = [['pending', 'قيد المتابعة'], ['started', 'بدأ الخطة'], ['closed', 'أُغلق'], ['all', 'الكل']];

const failed = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ');
const todayIso = () => iso(cairoTodayDate());
/** Whole days from today to a 'YYYY-MM-DD' (negative: in the past). */
function daysFromToday(day: string | null | undefined) {
  const d = parseIso(day);
  return d ? Math.round((d.getTime() - cairoTodayDate().getTime()) / 86400000) : null;
}
/** «الثلاثاء 25 نوفمبر» without the weekday, for the small lines under a cell. */
const shortDate = (day: string | null | undefined) => (day ? longDate(day, false) || day : '');
/** 'YYYY-MM-DD HH:MM…' UTC stamp → «25 نوفمبر». */
const stampDay = (at: string | null | undefined) => (at ? shortDate(iso(new Date(`${at.slice(0, 19).replace(' ', 'T')}Z`))) : '');

/** «المكالمة القادمة»: when the rep is meant to ring, said as "today", "late by N days" or "in N days". */
function NextCall({ c }: { c: PlanCase }) {
  if (c.state === 'started') return <span className="pill good">بدأ{c.planStartedOn ? ` ${shortDate(c.planStartedOn)}` : ''}</span>;
  if (c.state === 'closed') return <span className="pill muted">{c.closedReasonLabel ?? 'أُغلقت'}</span>;
  const n = daysFromToday(c.nextOn);
  if (n == null) return <span className="hint">—</span>;
  return (
    <>
      {n < 0 ? <span className="pill bad">متأخرة {-n} يوم</span> : n === 0 ? <span className="pill warn">اليوم</span> : <span className="pill muted">بعد {n} يوم</span>}
      <div className="hint">{shortDate(c.nextOn)}</div>
    </>
  );
}

/** «آخر تواصل»: days since the last ring, note or the visit; a week or more needs a call. */
function LastContact({ c }: { c: PlanCase }) {
  const n = c.daysSinceContact;
  if (n == null) return <span className="hint">—</span>;
  const text = n === 0 ? 'اليوم' : n === 1 ? 'أمس' : `منذ ${n} يوم`;
  if (c.stale) return <span className="pill bad" title={`لم يتواصل معه أحد منذ ${c.staleAfterDays ?? 7} أيام أو أكثر، وأُرسل تنبيه للمسؤول`}>{text} ⚠</span>;
  return <span>{text}</span>;
}

/** «التذكير»: whether the rep's phone has shown the «اتصل بـ…» notification since the client was last talked to. */
function Reminder({ c }: { c: PlanCase }) {
  if (c.state !== 'pending') return <span className="hint">—</span>;
  if (c.reminded) return <span className="pill good" title="وصل للمسؤول تنبيه على التطبيق ليتصل به">تم التذكير{c.remindedAt ? ` ${stampDay(c.remindedAt)}` : ''}</span>;
  if (c.stale) return <span className="pill bad" title="مرّ أسبوع دون تواصل ولم يصل التنبيه لهاتف المسؤول بعد (التطبيق مغلق أو الإشعارات متوقفة)">لم يُذكَّر بعد</span>;
  return <span className="hint" title={`يُرسل التنبيه بعد ${c.staleAfterDays ?? 7} أيام دون تواصل`}>لا يحتاج بعد</span>;
}

type CaseNote = NonNullable<PlanCase['notes']>[number];
/** «ياسمين رشدي · 17 أكتوبر · لم يقرر بعد»: who wrote a note, when, and the call's result. */
const noteMeta = (n: CaseNote) => [n.byName, stampDay(n.at), n.outcomeLabel].filter(Boolean).join(' · ');

/** «الملاحظات»: the newest notes the reps (or the dashboard) wrote, each with who and when. The cell cuts long ones; a click opens them whole. */
function Notes({ c, onAdd, onOpen }: { c: PlanCase; onAdd: () => void; onOpen: () => void }) {
  const notes = c.notes ?? [];
  return (
    <div className="plan-notes">
      {notes.length === 0 && <span className="hint">لا توجد</span>}
      {notes.slice(0, 2).map((n, i) => (
        <button key={i} type="button" className="plan-note" aria-haspopup="dialog" title="اضغط لعرض الملاحظة كاملة" onClick={onOpen}>
          <span className="plan-note-text">{n.note}</span>
          <span className="hint">{noteMeta(n)}</span>
        </button>
      ))}
      {notes.length > 2 && <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onOpen}>+{notes.length - 2} أقدم</button>}
      <button type="button" className="link-btn" onClick={onAdd}>+ ملاحظة</button>
    </div>
  );
}

/** The notes of one case, whole, newest first. */
function NotesDialog({ c, title, onClose, onAdd }: { c: PlanCase; title: string; onClose: () => void; onAdd: () => void }) {
  return (
    <ModalShell title={`ملاحظات ${title}`} onClose={onClose} wide>
      <div className="plan-notes-full">
        {(c.notes ?? []).map((n, i) => (
          <div key={i} className="plan-note-full">
            <p>{n.note}</p>
            <div className="hint">{noteMeta(n)}</div>
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button type="button" className="primary" onClick={onClose} autoFocus>إغلاق</button>
        <button type="button" onClick={onAdd}>+ ملاحظة</button>
      </div>
    </ModalShell>
  );
}

/** One case corrected from the table: the visit day, the day of the next call, and a note. */
function EditCase({ c, title, focusNote, onClose, onSaved }: { c: PlanCase; title: string; focusNote?: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const today = todayIso();
  const [visitDay, setVisitDay] = useState(c.visitDay ?? '');
  const [nextOn, setNextOn] = useState(c.nextOn ?? '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = c.state === 'pending';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, string> = {};
      if (!focusNote && visitDay && visitDay !== c.visitDay) body.visitDay = visitDay;
      if (!focusNote && pending && nextOn && nextOn !== c.nextOn) body.nextOn = nextOn;
      if (Object.keys(body).length) await apiRequest(`/plan-followups/${c.caseId}`, { method: 'PATCH', body });
      if (note.trim()) await apiRequest(`/plan-followups/${c.caseId}/note`, { method: 'POST', body: { note: note.trim() } });
      onSaved(note.trim() && !Object.keys(body).length ? `أُضيفت الملاحظة على ${title}` : `حُفظت تعديلات ${title}`);
    } catch (err) {
      setError(failed(err));
      setSaving(false);
    }
  }

  return (
    <ModalShell title={focusNote ? `ملاحظة على ${title}` : `تعديل ${title}`} onClose={onClose} busy={saving}>
      <form onSubmit={submit} noValidate>
        {!focusNote && (
          <div className="lead-form-row">
            <div className="field">
              <label htmlFor="plan-visit">تاريخ الزيارة</label>
              <DateField id="plan-visit" value={visitDay} max={today} onChange={setVisitDay} required />
            </div>
            {pending && (
              <div className="field">
                <label htmlFor="plan-next">موعد المكالمة القادمة</label>
                <DateField id="plan-next" value={nextOn} min={today} onChange={setNextOn} required />
              </div>
            )}
          </div>
        )}
        <div className="field">
          <label htmlFor="plan-note">{focusNote ? 'الملاحظة' : 'ملاحظة جديدة (اختياري)'}</label>
          <textarea id="plan-note" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ماذا قال المريض، أو ما المطلوب من المسؤول…" autoFocus={focusNote} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="submit" className="primary" disabled={saving || (focusNote && !note.trim())}>{saving ? 'جارٍ الحفظ…' : 'احفظ'}</button>
          <button type="button" onClick={onClose} disabled={saving}>إلغاء</button>
        </div>
      </form>
    </ModalShell>
  );
}

/** الخطة العلاجية: the chase after an examination until the plan starts or is closed, on GET /api/plan-followups. */
export function PlanFollowupView({ planWord }: { planWord: string }) {
  const t = useTerms();
  const [state, setState] = useState('pending');
  const [doctorId, setDoctorId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [userId, setUserId] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [doctors, setDoctors] = useState<Opt[]>([]);
  const [campaigns, setCampaigns] = useState<Opt[]>([]);
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{ c: PlanCase; note?: boolean } | null>(null);
  const [reading, setReading] = useState<PlanCase | null>(null);
  const { toast, toasts } = useToasts();

  useEffect(() => {
    apiRequest<any[]>('/doctors').then((d) => setDoctors((d ?? []).map((x) => ({ id: Number(x.id), name: String(x.name) })))).catch(() => setDoctors([]));
    apiRequest<any[]>('/campaigns').then((c) => setCampaigns((c ?? []).map((x) => ({ id: Number(x.id), name: String(x.name), doctorId: x.doctor_id ?? x.doctorId ?? null })))).catch(() => setCampaigns([]));
  }, []);

  // the search waits for the typing to stop
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(h); }, [text]);

  useEffect(() => {
    setError(null);
    const p = new URLSearchParams({ state });
    if (doctorId) p.set('doctorId', doctorId);
    if (campaignId) p.set('campaignId', campaignId);
    if (userId) p.set('userId', userId);
    if (q) p.set('q', q);
    apiRequest<Resp>(`/plan-followups?${p}`).then(setData).catch((e) => { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); });
  }, [state, doctorId, campaignId, userId, q, reload]);

  const campaignOpts = useMemo(() => (doctorId ? campaigns.filter((c) => String(c.doctorId) === doctorId) : campaigns), [campaigns, doctorId]);
  const filtered = !!(doctorId || campaignId || userId || text.trim());
  const s = data?.summary;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PlanLeadSearch planWord={planWord} leadWord={t.lead} unitWord={t.unit} />
      {s && (
        <div className="tiles">
          <div className="tile"><span className="bar" style={{ background: 'var(--brand)' }} /><div className="label">{t.status_examined}</div><div className="value">{s.examined}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">بدأوا {planWord}</div><div className="value">{s.started}</div><div className="pct">{s.startedAfterFollowup} بعد متابعة</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">قيد المتابعة</div><div className="value">{s.pending}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">مستحق الآن</div><div className="value">{s.due}</div></div>
          <div className="tile"><span className="bar" style={{ background: 'var(--text-muted)' }} /><div className="label">دون مسؤول</div><div className="value">{s.unowned}</div></div>
        </div>
      )}
      <div className="card fin-filters" role="search" aria-label={`تصفية ${planWord}`}>
        <div className="plan-states" role="group" aria-label="الحالة">
          {STATES.map(([k, l]) => <button key={k} type="button" aria-pressed={state === k} className={state === k ? 'primary' : ''} onClick={() => setState(k)}>{l}</button>)}
        </div>
        <label><span>{t.unit}</span>
          <Select value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setCampaignId(''); }}>
            <option value="">كل {t.units}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        <label><span>{t.campaign}</span>
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">كل {t.campaigns}</option>
            {campaignOpts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label><span>الموظف</span>
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">كل الموظفين</option>
            {(data?.reps ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value="none">دون مسؤول</option>
          </Select>
        </label>
        <label className="fin-search"><span>بحث</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={`اسم ${t.lead} أو أي رقم له، أو اسم ${t.campaign} أو ${t.unit}`} />
        </label>
        {filtered && <button type="button" onClick={() => { setDoctorId(''); setCampaignId(''); setUserId(''); setText(''); }}>مسح التصفية</button>}
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      {data && (
        <p className="hint plan-legend">
          <b>المكالمة القادمة</b>: اليوم الذي يجب أن يتصل فيه المسؤول بالمريض، ويظهر بالأحمر إذا فات موعده.{' '}
          <b>المكالمات</b>: كم مرة سُجّلت نتيجة اتصال من أصل {data.rules?.maxTries ?? 4}، وبعد آخرها تُغلق الحالة تلقائيًا.{' '}
          <b>آخر تواصل</b>: منذ متى كُلّم المريض أو كُتبت عليه ملاحظة؛ إذا مرّ {data.rules?.staleAfterDays ?? 7} أيام يصل للمسؤول تنبيه على التطبيق ليتصل به.{' '}
          <b>التذكير</b>: هل وصل هذا التنبيه لهاتف المسؤول أم لا.
        </p>
      )}
      {data && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الحالة</th><th>الجوال</th><th>{t.unit}</th><th>{t.campaign}</th><th>الزيارة</th>
                <th title="منذ متى كُلّم المريض أو كُتبت عليه ملاحظة">آخر تواصل</th>
                <th title="اليوم الذي يجب أن يتصل فيه المسؤول بالمريض">المكالمة القادمة</th>
                <th title={`عدد نتائج الاتصال المسجّلة من أصل ${data.rules?.maxTries ?? 4}`}>المكالمات</th>
                <th title="هل وصل للمسؤول تنبيه على التطبيق ليتصل بالمريض">التذكير</th>
                <th>الملاحظات</th><th>المسؤول</th><th />
              </tr>
            </thead>
            <tbody>
              {data.cases.length === 0 && <tr><td colSpan={12} className="hint">{filtered ? 'لا توجد حالات مطابقة للتصفية.' : 'لا يوجد حالات هنا.'}</td></tr>}
              {data.cases.map((c) => (
                <tr key={c.caseId}>
                  <td>
                    {c.leadId ? <Link href={`/leads/${c.leadId}`}>{c.caseName || c.leadName}</Link> : c.caseName}
                    {c.leadName && c.caseName && c.leadName !== c.caseName && <div className="hint">{t.lead}: {c.leadName}</div>}
                  </td>
                  <td dir="ltr" className="nowrap">{c.phone ?? '—'}</td>
                  <td>{c.clinicName ?? c.doctorName ?? '—'}</td>
                  <td>{c.campaignName ?? <span className="hint">—</span>}</td>
                  <td className="nowrap">
                    {c.visitDay ? shortDate(c.visitDay) : '—'}
                    {c.daysSinceVisit != null && <div className="hint">منذ {c.daysSinceVisit} يوم</div>}
                  </td>
                  <td className="nowrap"><LastContact c={c} /></td>
                  <td className="nowrap"><NextCall c={c} /></td>
                  <td className="nowrap">
                    {c.tries} من {c.maxTries}
                    {c.lastOutcomeLabel && <div className="hint">آخرها: {c.lastOutcomeLabel}</div>}
                  </td>
                  <td className="nowrap"><Reminder c={c} /></td>
                  <td><Notes c={c} onAdd={() => setEditing({ c, note: true })} onOpen={() => setReading(c)} /></td>
                  <td>{c.ownerName ?? <span className="hint">—</span>}</td>
                  <td className="nowrap">
                    <button type="button" onClick={() => setEditing({ c })}>تعديل</button>{' '}
                    {c.phone && <a className="btn" href={`tel:${c.phone}`}>اتصال</a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {reading && (
        <NotesDialog
          c={reading}
          title={reading.caseName || reading.leadName || `${t.lead}`}
          onClose={() => setReading(null)}
          onAdd={() => { setEditing({ c: reading, note: true }); setReading(null); }}
        />
      )}
      {editing && (
        <EditCase
          c={editing.c}
          title={editing.c.caseName || editing.c.leadName || `${t.lead}`}
          focusNote={editing.note}
          onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); toast(msg, 'good'); setReload((n) => n + 1); }}
        />
      )}
      {toasts}
    </div>
  );
}

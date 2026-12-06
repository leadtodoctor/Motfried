'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { statusLabel } from '../../lib/leads';
import { useTerms } from '../shell/TermsProvider';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { Select } from '../ui/Select';

export interface RecordingRow {
  id: number;
  user_id: string;
  rep_name: string;
  phone_number: string;
  lead_id: number | null;
  lead_name: string | null;
  feedback_count: number;
  direction: string;
  duration_seconds: number;
  occurred_at: number;
  size_bytes: number;
}

/** An answered lead call whose recording never reached the server (RecordingAlertsJob). */
export interface RecordingAlert {
  id: number;
  user_id: string;
  rep_name: string;
  lead_id: number | null;
  lead_name: string | null;
  lead_status: string | null;
  phone_number: string;
  occurred_at: number;
  duration_seconds: number;
  /** The recording reached the server after the alert opened: shown, but the alert stays until «تم الاطلاع». */
  recording_arrived_at: number | null;
  feedback_count: number;
}

interface Note { id: number; body: string; author_name: string; created_at: number | null; read_at: number | null }

const DIRECTION: Record<string, string> = { outbound: 'صادرة', inbound: 'واردة', missed: 'فائتة' };
const clock = (ms: number) => new Date(ms).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
const mins = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
/** Tells the sidebar's badge on «تسجيلات المكالمات» the new number of open alerts. */
const badge = (n: number) => window.dispatchEvent(new CustomEvent('motfried:recording-alerts', { detail: n }));

/**
 * تسجيلات المكالمات (recordings.manage only): who recorded which call with which lead, played from the private bucket
 * through a signed link per click (valid 10 minutes); a note on any call goes to its Setter in the app. On top: the
 * answered lead calls that reached the server with no recording.
 */
export function RecordingsView({ initial, total, alerts: initialAlerts = [], companyId, canCloseAlerts = false }: { initial: RecordingRow[]; total: number; alerts?: RecordingAlert[]; companyId?: string; canCloseAlerts?: boolean }) {
  const t = useTerms();
  const [rows, setRows] = useState(initial);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [rep, setRep] = useState('');
  const [playing, setPlaying] = useState<number | null>(null);
  const [src, setSrc] = useState('');
  const { toast, toasts } = useToasts();
  const { confirmDialog, openDialog, dialog } = useDialogs();

  const reps = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.user_id, r.rep_name);
    for (const a of alerts) m.set(a.user_id, a.rep_name);
    return [...m.entries()];
  }, [rows, alerts]);
  const shown = rep ? rows.filter((r) => r.user_id === rep) : rows;
  const shownAlerts = rep ? alerts.filter((a) => a.user_id === rep) : alerts;
  const groups = useMemo(() => {
    const m = new Map<string, RecordingRow[]>();
    for (const r of shown) m.set(r.rep_name, [...(m.get(r.rep_name) ?? []), r]);
    return [...m.entries()];
  }, [shown]);
  const q = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';

  async function play(r: RecordingRow) {
    try {
      const res = await apiRequest<{ url: string }>(`/recordings/${r.id}/audio-url${q}`);
      setSrc(res.url);
      setPlaying(r.id);
    } catch (e) {
      toast(errText(e, 'تعذّر تشغيل التسجيل'), 'bad');
    }
  }

  async function remove(r: RecordingRow) {
    const ok = await confirmDialog(`حذف تسجيل ${r.rep_name} (${r.phone_number})`, {
      sub: 'سيُحذف التسجيل نهائيًا مع ملاحظاته، ولا يمكن استرجاعه.',
      confirmLabel: 'احذف',
    });
    if (!ok) return;
    try {
      await apiRequest(`/recordings/${r.id}${q}`, { method: 'DELETE' });
      setRows((x) => x.filter((y) => y.id !== r.id));
      if (playing === r.id) { setPlaying(null); setSrc(''); }
      toast('حُذف التسجيل', 'good');
    } catch (e) {
      toast(errText(e, 'حدثت مشكلة، حاول مرة أخرى'), 'bad');
    }
  }

  /**
   * A note for the Setter on a call, recorded or not (an alert); the notes already written are listed above the box.
   * Returns true when one was sent.
   */
  async function writeNote(path: string, r: { rep_name: string; lead_name: string | null; phone_number: string; occurred_at: number }, missing: boolean) {
    let previous: Note[] = [];
    try {
      previous = await apiRequest<Note[]>(`${path}${q}`);
    } catch { /* the form still opens; only the history is missing */ }
    const history = previous.map((n) => `• ${n.body} (${n.author_name}، ${n.created_at ? clock(n.created_at) : ''}${n.read_at ? '، قرأها' : '، لم تُقرأ بعد'})`).join('\n');
    const who = r.lead_name ? `${r.lead_name} (${r.phone_number})` : r.phone_number;
    let sent = false;
    await openDialog({
      title: `ملاحظة لـ${r.rep_name}`,
      sub: `على مكالمته مع ${who} في ${clock(r.occurred_at)}${missing ? '، التي لم يصل تسجيلها' : ''}. تصله في التطبيق في «ملاحظات الإدارة».${history ? `\n\nملاحظات سابقة:\n${history}` : ''}`,
      confirmLabel: 'إرسال الملاحظة',
      danger: false,
      fields: [{ name: 'body', label: 'الملاحظة', type: 'textarea', required: true, placeholder: missing ? 'مثال: المكالمة لم تُسجَّل، تأكدي من تفعيل التسجيل التلقائي' : 'مثال: عرّفي العميل بالخدمة قبل السعر' }],
      submit: async (v) => {
        await apiRequest(`${path}${q}`, { method: 'POST', body: { body: v.body.trim() } });
        sent = true;
        toast(`أُرسلت الملاحظة إلى ${r.rep_name}`, 'good');
      },
    });
    return sent;
  }

  async function note(r: RecordingRow) {
    if (await writeNote(`/recordings/${r.id}/feedback`, r, false)) {
      setRows((x) => x.map((y) => (y.id === r.id ? { ...y, feedback_count: y.feedback_count + 1 } : y)));
    }
  }

  async function alertNote(a: RecordingAlert) {
    if (await writeNote(`/recordings/alerts/${a.id}/feedback`, a, true)) {
      setAlerts((x) => x.map((y) => (y.id === a.id ? { ...y, feedback_count: y.feedback_count + 1 } : y)));
    }
  }

  /** «تم الاطلاع»: the CRM Admin writes it to close the alert; nothing else closes it. */
  async function seen(a: RecordingAlert) {
    const who = a.lead_name ? `${a.lead_name} (${a.phone_number})` : a.phone_number;
    await openDialog({
      title: 'إغلاق التنبيه',
      sub: `مكالمة ${a.rep_name} مع ${who} في ${clock(a.occurred_at)}. اكتب «تم الاطلاع»، ويمكنك أن تضيف بعدها ما فعلته. يبقى ما تكتبه مسجّلًا مع التنبيه.`,
      confirmLabel: 'إغلاق التنبيه',
      danger: false,
      fields: [{ name: 'note', label: 'النص', type: 'text', required: true, placeholder: 'تم الاطلاع' }],
      validate: (v) => (v.note.trim().replace(/[إأآ]/g, 'ا').startsWith('تم الاطلاع') ? null : 'اكتب «تم الاطلاع» في أول النص'),
      submit: async (v) => {
        await apiRequest(`/recordings/alerts/${a.id}/seen${q}`, { method: 'POST', body: { note: v.note.trim() } });
        const left = alerts.filter((x) => x.id !== a.id);
        setAlerts(left);
        badge(left.length);
        toast('أُغلق التنبيه', 'good');
      },
    });
  }

  return (
    <div className="page">
      {toasts}
      {dialog}
      <div className="card" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="hint">
          الموظف{' '}
          <Select value={rep} onChange={(e) => setRep(e.target.value)}>
            <option value="">كل الموظفين</option>
            {reps.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </label>
        <span className="hint">{shown.length} تسجيل{total > rows.length ? ` (آخر ${rows.length} من ${total})` : ''}</span>
      </div>

      {shownAlerts.length > 0 && (
        <section className="card rec-alerts" style={{ padding: 12, marginTop: 12 }}>
          <h3 style={{ margin: '0 0 4px', color: 'var(--critical)' }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20, verticalAlign: 'middle', marginInlineEnd: 6 }}>warning</span>
            مكالمات بدون تسجيل ({shownAlerts.length})
          </h3>
          <p className="hint" style={{ margin: '0 0 8px' }}>
            مكالمات تم الرد فيها مع {t.leads} ولم يصل تسجيلها بعد 20 دقيقة من انتهائها: إما أن الهاتف لم يسجّلها، أو أن التطبيق لم يرفعها. يمكنك إرسال ملاحظة للـ Call Center عن أي منها، ولا يُغلق التنبيه إلا عندما يكتب الـ CRM Admin «تم الاطلاع»{canCloseAlerts ? '' : '؛ هذا الإغلاق له وحده'}.
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الـ Call Center</th><th>{t.lead}</th><th>الوقت</th><th>المدة</th><th>الحالة المسجّلة</th><th>ملاحظة للـ Call Center</th><th /></tr></thead>
              <tbody>
                {shownAlerts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.rep_name}</td>
                    <td>
                      {a.lead_id ? <Link href={`/leads/${a.lead_id}`}>{a.lead_name || `#${a.lead_id}`}</Link> : '—'}
                      <div className="hint" dir="ltr" style={{ textAlign: 'end' }}>{a.phone_number}</div>
                    </td>
                    <td className="nowrap">
                      {clock(a.occurred_at)}
                      {a.recording_arrived_at && <div className="hint">وصل التسجيل لاحقًا في {clock(a.recording_arrived_at)}</div>}
                    </td>
                    <td>{mins(a.duration_seconds)}</td>
                    <td>{a.lead_status ? statusLabel(a.lead_status, t) : '—'}</td>
                    <td>
                      <button type="button" className="btn" onClick={() => alertNote(a)}>
                        <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16 }}>rate_review</span>
                        {a.feedback_count > 0 ? `ملاحظة (${a.feedback_count})` : 'ملاحظة'}
                      </button>
                    </td>
                    <td>{canCloseAlerts && <button type="button" className="btn" onClick={() => seen(a)}>تم الاطلاع</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {groups.length === 0 && (
        <p className="hint">
          لا توجد تسجيلات بعد. يرفعها تطبيق الـ Call Center تلقائيًا بعد كل مكالمة، بشرط تفعيل «تسجيل المكالمات تلقائيًا» في تطبيق
          الاتصال على الهاتف، والسماح للتطبيق بالوصول إلى الملفات الصوتية. تظهر حالة الرفع في الصفحة الرئيسية للتطبيق.
        </p>
      )}
      {groups.map(([name, list]) => (
        <section key={name} className="card" style={{ padding: 12, marginTop: 12 }}>
          <h3 style={{ margin: '0 0 8px' }}>{name} <span className="hint">({list.length})</span></h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الوقت</th><th>{t.lead}</th><th>النوع</th><th>المدة</th><th>الصوت</th><th>ملاحظة للـ Call Center</th><th /></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{clock(r.occurred_at)}</td>
                    <td>
                      {r.lead_id ? <Link href={`/leads/${r.lead_id}`}>{r.lead_name || `#${r.lead_id}`}</Link> : <span className="hint">دون {t.lead}</span>}
                      <div className="hint" dir="ltr" style={{ textAlign: 'end' }}>{r.phone_number}</div>
                    </td>
                    <td>{DIRECTION[r.direction] ?? r.direction}</td>
                    <td>{mins(r.duration_seconds)}</td>
                    <td>
                      {playing === r.id ? (
                        <audio controls autoPlay preload="none" src={src} />
                      ) : (
                        <button type="button" className="btn" onClick={() => play(r)}>تشغيل</button>
                      )}
                    </td>
                    <td>
                      <button type="button" className="btn" onClick={() => note(r)}>
                        <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16 }}>rate_review</span>
                        {r.feedback_count > 0 ? `ملاحظة (${r.feedback_count})` : 'ملاحظة'}
                      </button>
                    </td>
                    <td><button type="button" className="btn danger" onClick={() => remove(r)}>حذف</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

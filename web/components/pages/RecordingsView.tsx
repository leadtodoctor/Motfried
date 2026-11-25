'use client';

import { useMemo, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { Select } from '../ui/Select';

export interface RecordingRow {
  id: number;
  user_id: string;
  rep_name: string;
  phone_number: string;
  direction: string;
  duration_seconds: number;
  occurred_at: number;
  size_bytes: number;
}

const DIRECTION: Record<string, string> = { outbound: 'صادرة', inbound: 'واردة', missed: 'فايتة' };
const clock = (ms: number) => new Date(ms).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
const mins = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

/**
 * تسجيلات المكالمات: only for roles holding recordings.manage. Recordings are grouped by Setter (rep) and the audio is
 * played from the private bucket through a signed link that the API hands out per click (valid 10 minutes), so a copied link soon stops working.
 */
export function RecordingsView({ initial, total, companyId }: { initial: RecordingRow[]; total: number; companyId?: string }) {
  const [rows, setRows] = useState(initial);
  const [rep, setRep] = useState('');
  const [playing, setPlaying] = useState<number | null>(null);
  const [src, setSrc] = useState('');
  const { toast, toasts } = useToasts();
  const { confirmDialog, dialog } = useDialogs();

  const reps = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.user_id, r.rep_name);
    return [...m.entries()];
  }, [rows]);
  const shown = rep ? rows.filter((r) => r.user_id === rep) : rows;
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
      toast(e instanceof ApiError ? e.message : 'تعذّر تشغيل التسجيل', 'bad');
    }
  }

  async function remove(r: RecordingRow) {
    const ok = await confirmDialog(`حذف تسجيل ${r.rep_name} (${r.phone_number})`, {
      sub: 'هيتمسح ملف الصوت نهائيًا ومش هينفع يرجع.',
      confirmLabel: 'احذف',
    });
    if (!ok) return;
    try {
      await apiRequest(`/recordings/${r.id}${q}`, { method: 'DELETE' });
      setRows((x) => x.filter((y) => y.id !== r.id));
      if (playing === r.id) { setPlaying(null); setSrc(''); }
      toast('اتمسح التسجيل', 'good');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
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
      {groups.length === 0 && (
        <p className="hint">
          لسه مفيش تسجيلات. التسجيل بيترفع لوحده من تطبيق الـ Setter بعد كل مكالمة، بشرط إن «تسجيل المكالمات تلقائياً» يكون شغّال في تطبيق
          الاتصال على الموبايل، وإن الموظف سمح للتطبيق بالوصول للملفات الصوتية. حالة الرفع بتظهر للموظف في الصفحة الرئيسية للتطبيق.
        </p>
      )}
      {groups.map(([name, list]) => (
        <section key={name} className="card" style={{ padding: 12, marginTop: 12 }}>
          <h3 style={{ margin: '0 0 8px' }}>{name} <span className="hint">({list.length})</span></h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الوقت</th><th>الرقم</th><th>النوع</th><th>المدة</th><th>الحجم</th><th>الصوت</th><th /></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{clock(r.occurred_at)}</td>
                    <td dir="ltr" className="nowrap">{r.phone_number}</td>
                    <td>{DIRECTION[r.direction] ?? r.direction}</td>
                    <td>{mins(r.duration_seconds)}</td>
                    <td className="nowrap">{mb(r.size_bytes)}</td>
                    <td>
                      {playing === r.id ? (
                        <audio controls autoPlay preload="none" src={src} />
                      ) : (
                        <button type="button" className="btn" onClick={() => play(r)}>تشغيل</button>
                      )}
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

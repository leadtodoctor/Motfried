'use client';

import { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import type { RecordingRow } from './RecordingsView';

const DIRECTION: Record<string, string> = { outbound: 'صادرة', inbound: 'واردة', missed: 'فايتة' };
const clock = (ms: number) => new Date(ms).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
const mins = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The calls recorded with this lead (matched by number when the app uploaded them), newest first, each playable. */
export function LeadRecordings({ rows }: { rows: RecordingRow[] }) {
  const [src, setSrc] = useState<string | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function play(r: RecordingRow) {
    setError(null);
    try {
      const res = await apiRequest<{ url: string }>(`/recordings/${r.id}/audio-url`);
      setSrc(res.url);
      setPlaying(r.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'تعذّر تشغيل التسجيل');
    }
  }

  if (rows.length === 0) return <p className="hint">لا توجد تسجيلات لهذا الليد بعد. يرفعها التطبيق تلقائيًا عند توفر الإنترنت.</p>;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)' }}>{error}</p>}
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {rows.map((r) => (
          <li key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--gridline)', paddingBottom: 8 }}>
            <button type="button" className="btn" onClick={() => play(r)} aria-label={`شغّل تسجيل ${clock(r.occurred_at)}`}>
              {playing === r.id ? '▶ شغّال' : '▶ اسمع'}
            </button>
            <span className="hint nowrap">{clock(r.occurred_at)}</span>
            <span>{DIRECTION[r.direction] ?? r.direction} · {mins(r.duration_seconds)}</span>
            <span className="hint">{r.rep_name}</span>
          </li>
        ))}
      </ol>
      {src && <audio key={src} src={src} controls autoPlay style={{ width: '100%' }} />}
    </div>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiRequest } from '../../lib/http';
import { LEAD_STATUSES, statusLabel } from '../../lib/leads';
import type { Terms } from '../../lib/terms';
import { Select } from '../ui/Select';

/** Status + notes of one lead: PATCH /api/leads/:id. */
export function LeadStatusEditor({ id, status, notes, terms }: { id: number; status: string; notes: string; terms: Terms }) {
  const router = useRouter();
  const [st, setSt] = useState(status);
  const [note, setNote] = useState(notes);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await apiRequest(`/leads/${id}`, { method: 'PATCH', body: { status: st, notes: note } });
      setMsg('حُفظ');
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <label className="hint" htmlFor="lead-status">الحالة</label>
      <Select id="lead-status" value={st} onChange={(e) => setSt(e.target.value)}>
        {LEAD_STATUSES.map((s) => (
          <option key={s} value={s}>{statusLabel(s, terms)}</option>
        ))}
      </Select>
      <label className="hint" htmlFor="lead-notes">ملاحظات</label>
      <textarea id="lead-notes" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
        {msg && <span className="hint" role="status">{msg}</span>}
      </div>
    </div>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { LeadStatus as CompanyStatus } from '../../lib/campaigns';
import { ApiError, apiRequest } from '../../lib/http';
import type { LeadRow } from '../../lib/leads';
import type { Terms } from '../../lib/terms';
import type { Service } from '../../lib/types';
import { Select } from '../ui/Select';
import { initialPick, LeadStatusFields, needsBooking, pickBody, pickError, type StatusPick } from './LeadStatusFields';

/**
 * Status + notes of one lead (its own page): PATCH /api/leads/:id. The status is picked as on the leads list: the
 * company's own statuses with an optional call-back day and hour, or «حجز» with its appointment.
 */
export function LeadStatusEditor({
  lead,
  terms,
  statuses,
  services,
}: {
  lead: LeadRow;
  terms: Terms;
  statuses: CompanyStatus[];
  services: Service[];
}) {
  const router = useRouter();
  const [pick, setPick] = useState<StatusPick>(() => initialPick(lead));
  const [serviceId, setServiceId] = useState(lead.service_id ? String(lead.service_id) : '');
  const [note, setNote] = useState(lead.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const booking = needsBooking(pick, lead);

  async function save() {
    const problem = pickError(pick, lead, terms, statuses);
    if (problem) return setMsg(problem);
    setBusy(true);
    setMsg(null);
    try {
      await apiRequest(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: { notes: note, ...pickBody(pick, lead, { service_id: serviceId ? Number(serviceId) : null, doctor_id: lead.doctor_id || null }, statuses) },
      });
      setMsg('حُفظ');
      setPick((p) => ({ ...p, remind_day: '', remind_time: '', day: '', case_name: '' }));
      router.refresh();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lead-form" style={{ display: 'grid', gap: 10 }}>
      <LeadStatusFields terms={terms} statuses={statuses} lead={lead} pick={pick} onChange={setPick} idPrefix="profile" />
      {booking && services.length > 0 && (
        <div className="field">
          <label htmlFor="profile-service">{terms.service}</label>
          <Select id="profile-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">—</option>
            {services
              .filter((s) => s.active || String(s.id) === serviceId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </Select>
        </div>
      )}
      <div className="field">
        <label htmlFor="lead-notes">ملاحظات</label>
        <textarea id="lead-notes" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
        {msg && <span className="hint" role="status">{msg}</span>}
      </div>
    </div>
  );
}

'use client';

import { useState, type FormEvent } from 'react';
import type { LeadStatus as CompanyStatus } from '../../lib/campaigns';
import { ApiError, apiRequest } from '../../lib/http';
import { statusLabel, type LeadRow } from '../../lib/leads';
import { withAl, type Terms } from '../../lib/terms';
import type { Service } from '../../lib/types';
import { cairoTodayDate, DateField, iso } from '../ui/DatePicker';
import { ModalShell } from '../ui/ModalShell';
import { Select } from '../ui/Select';

/**
 * The status a manager picks by hand, when adding a lead or from the leads list: «جديد», one of the company's own
 * statuses (settings → حالات العملاء), or «حجز» with its appointment. A visit's result (تم الكشف / لم يحضر) is not
 * offered: it comes from the booking. The value is 'new', 'booked', 's:<id>' (a company status) or 'k:<status>'
 * (the lead's current status when it is none of those, kept as is).
 */
export interface StatusPick {
  value: string;
  day: string;
  time: string;
  case_name: string;
}

export function initialPick(lead: Pick<LeadRow, 'status' | 'status_id'> | null): StatusPick {
  const value = !lead || lead.status === 'new' ? 'new' : lead.status_id ? `s:${lead.status_id}` : lead.status === 'booked' ? 'booked' : `k:${lead.status}`;
  return { value, day: '', time: '12:00', case_name: '' };
}

/** Whether the pick needs an appointment typed in: «حجز» on a lead that is not booked already. */
export const needsBooking = (pick: StatusPick, lead: Pick<LeadRow, 'status'> | null) => pick.value === 'booked' && lead?.status !== 'booked';

/** A problem with the pick, in words, or null. */
export function pickError(pick: StatusPick, lead: Pick<LeadRow, 'status'> | null, t: Terms): string | null {
  if (!needsBooking(pick, lead)) return null;
  if (!pick.day) return `حدد تاريخ ${withAl(t.booking)}`;
  if (!pick.time) return `حدد ساعة ${withAl(t.booking)}`;
  if (pick.day < iso(cairoTodayDate())) return `تاريخ ${withAl(t.booking)} فات؛ لزيارة تمت بالفعل اختر «${t.visit} تم بالفعل»`;
  return null;
}

/** The pick as the API's fields (POST /leads and PATCH /leads/:id). */
export function pickBody(pick: StatusPick, lead: Pick<LeadRow, 'status'> | null, extra: { service_id: number | null; doctor_id: number | null }) {
  if (pick.value === 'new') return { status: 'new' };
  if (pick.value.startsWith('s:')) return { status_id: Number(pick.value.slice(2)) };
  if (pick.value.startsWith('k:')) return { status: pick.value.slice(2) };
  if (!needsBooking(pick, lead)) return { status: 'booked' };
  return {
    status: 'booked',
    booking: {
      scheduled_for: `${pick.day}T${pick.time}`,
      service_id: extra.service_id,
      doctor_id: extra.doctor_id,
      case_name: pick.case_name.trim() || null,
    },
  };
}

export function LeadStatusFields({
  terms: t,
  statuses,
  lead,
  pick,
  onChange,
  idPrefix = 'lead',
}: {
  terms: Terms;
  statuses: CompanyStatus[];
  lead: Pick<LeadRow, 'status' | 'status_id' | 'status_label'> | null;
  pick: StatusPick;
  onChange: (pick: StatusPick) => void;
  idPrefix?: string;
}) {
  const set = (k: keyof StatusPick, v: string) => onChange({ ...pick, [k]: v });
  const own = statuses.filter((s) => s.id != null && (s.active || s.id === lead?.status_id));
  const today = iso(cairoTodayDate());
  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-status`}>الحالة</label>
        <Select id={`${idPrefix}-status`} value={pick.value} onChange={(e) => set('value', e.target.value)}>
          <option value="new">{statusLabel('new', t)}</option>
          {own.map((s) => (
            <option key={s.id} value={`s:${s.id}`}>
              {s.label}
            </option>
          ))}
          <option value="booked">{statusLabel('booked', t)}</option>
          {lead && pick.value.startsWith('k:') && <option value={pick.value}>{lead.status_label || statusLabel(lead.status, t)} (الحالية)</option>}
        </Select>
      </div>
      {needsBooking(pick, lead as Pick<LeadRow, 'status'> | null) && (
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor={`${idPrefix}-book-day`}>تاريخ {withAl(t.booking)}</label>
            <DateField id={`${idPrefix}-book-day`} min={today} value={pick.day} onChange={(day) => set('day', day)} />
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-book-time`}>الساعة</label>
            <input id={`${idPrefix}-book-time`} type="time" dir="ltr" value={pick.time} onChange={(e) => set('time', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-book-case`}>اسم {withAl(t.case)} (إن كان غير {withAl(t.client)})</label>
            <input id={`${idPrefix}-book-case`} type="text" maxLength={200} value={pick.case_name} onChange={(e) => set('case_name', e.target.value)} />
          </div>
        </div>
      )}
    </>
  );
}

/** «تغيير الحالة» from the leads list: the status alone, with the appointment when it becomes «حجز». */
export function LeadStatusDialog({
  terms: t,
  lead,
  statuses,
  services,
  onClose,
  onSaved,
}: {
  terms: Terms;
  lead: LeadRow;
  statuses: CompanyStatus[];
  services: Service[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [pick, setPick] = useState<StatusPick>(() => initialPick(lead));
  const [serviceId, setServiceId] = useState(lead.service_id ? String(lead.service_id) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const booking = needsBooking(pick, lead);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problem = pickError(pick, lead, t);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: pickBody(pick, lead, { service_id: serviceId ? Number(serviceId) : null, doctor_id: lead.doctor_id || null }),
      });
      onSaved(booking ? `سُجّل ${withAl(t.booking)} لـ${lead.name} يوم ${pick.day}` : `تغيّرت حالة ${lead.name}`);
    } catch (ex) {
      setBusy(false);
      setError(ex instanceof ApiError ? ex.message : 'حدثت مشكلة، حاول مرة أخرى');
    }
  }

  return (
    <ModalShell title={`حالة ${lead.name}`} onClose={onClose} busy={busy}>
      <form onSubmit={submit} noValidate className="lead-form">
        <LeadStatusFields terms={t} statuses={statuses} lead={lead} pick={pick} onChange={setPick} idPrefix="quick" />
        {booking && services.length > 0 && (
          <div className="field">
            <label htmlFor="quick-service">{t.service}</label>
            <Select id="quick-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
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
        <p className="hint">يُسجَّل التغيير في سجل {withAl(t.client)} باسمك.</p>
        <p className="error" role="alert">
          {error}
        </p>
        <div className="modal-actions">
          <button type="submit" className="primary" disabled={busy}>
            حفظ
          </button>
          <button type="button" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

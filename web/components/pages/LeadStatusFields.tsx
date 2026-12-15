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
  /** The call-back day and hour (the app's «متابعة لاحقة»), with a status still being worked. */
  remind_day: string;
  remind_time: string;
}

/** Statuses still being worked: a call-back may go with them, and must with «متابعة لاحقة». */
const OPEN = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up'];

/** What the pick means to the system: the status itself, or the kind of the company's own status. */
export function pickKind(pick: StatusPick, statuses: CompanyStatus[], lead: Pick<LeadRow, 'status'> | null): string {
  if (pick.value.startsWith('s:')) return statuses.find((s) => s.id === Number(pick.value.slice(2)))?.kind ?? '';
  if (pick.value.startsWith('k:')) return pick.value.slice(2);
  return pick.value === 'booked' && lead?.status === 'booked' ? 'booked' : pick.value;
}

/** Whether a call-back can be set with the pick. */
export const canRemind = (pick: StatusPick, statuses: CompanyStatus[], lead: Pick<LeadRow, 'status'> | null) => OPEN.includes(pickKind(pick, statuses, lead));

export function initialPick(lead: Pick<LeadRow, 'status' | 'status_id'> | null): StatusPick {
  const value = !lead || lead.status === 'new' ? 'new' : lead.status_id ? `s:${lead.status_id}` : lead.status === 'booked' ? 'booked' : `k:${lead.status}`;
  return { value, day: '', time: '12:00', case_name: '', remind_day: '', remind_time: '' };
}

/** Whether the pick needs an appointment typed in: «حجز» on a lead that is not booked already. */
export const needsBooking = (pick: StatusPick, lead: Pick<LeadRow, 'status'> | null) => pick.value === 'booked' && lead?.status !== 'booked';

/** A problem with the pick, in words, or null. */
export function pickError(pick: StatusPick, lead: Pick<LeadRow, 'status'> | null, t: Terms, statuses: CompanyStatus[]): string | null {
  if (canRemind(pick, statuses, lead)) {
    const kind = pickKind(pick, statuses, lead);
    if (!pick.remind_day && !pick.remind_time) return kind === 'follow_up' && pick.value !== initialPick(lead as LeadRow | null).value ? 'اختر يوم وساعة الاتصال' : null;
    if (!pick.remind_day) return 'اختر يوم الاتصال';
    if (!pick.remind_time) return 'اختر ساعة الاتصال';
    if (new Date(`${pick.remind_day}T${pick.remind_time}`) <= new Date()) return 'موعد الاتصال مضى، اختر موعدًا قادمًا';
    return null;
  }
  if (!needsBooking(pick, lead)) return null;
  if (!pick.day) return `حدد تاريخ ${withAl(t.booking)}`;
  if (!pick.time) return `حدد ساعة ${withAl(t.booking)}`;
  if (pick.day < iso(cairoTodayDate())) return `تاريخ ${withAl(t.booking)} فات؛ لزيارة تمت بالفعل اختر «${t.visit} تم بالفعل»`;
  return null;
}

/** The pick as the API's fields (POST /leads and PATCH /leads/:id). */
export function pickBody(pick: StatusPick, lead: Pick<LeadRow, 'status'> | null, extra: { service_id: number | null; doctor_id: number | null }, statuses: CompanyStatus[]) {
  const remind = canRemind(pick, statuses, lead) && pick.remind_day && pick.remind_time ? { remind_at: `${pick.remind_day}T${pick.remind_time}` } : {};
  if (pick.value === 'new') return { status: 'new', ...remind };
  if (pick.value.startsWith('s:')) return { status_id: Number(pick.value.slice(2)), ...remind };
  if (pick.value.startsWith('k:')) return { status: pick.value.slice(2), ...remind };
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
      {canRemind(pick, statuses, lead) && (
        <>
          <div className="lead-form-row">
            <div className="field">
              <label htmlFor={`${idPrefix}-remind-day`}>يوم الاتصال{pickKind(pick, statuses, lead) === 'follow_up' ? '' : ' (اختياري)'}</label>
              <DateField id={`${idPrefix}-remind-day`} min={today} value={pick.remind_day} onChange={(d) => set('remind_day', d)} clearable />
            </div>
            <div className="field">
              <label htmlFor={`${idPrefix}-remind-time`}>الساعة</label>
              <input id={`${idPrefix}-remind-time`} type="time" dir="ltr" value={pick.remind_time} onChange={(e) => set('remind_time', e.target.value)} />
            </div>
          </div>
          {pick.remind_day && (
            <p className="hint">يصل تذكير في هذا الموعد إلى {withAl(t.rep)} المسؤول عن {withAl(t.client)}، ويظهر في المتابعات.</p>
          )}
        </>
      )}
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
    const problem = pickError(pick, lead, t, statuses);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: pickBody(pick, lead, { service_id: serviceId ? Number(serviceId) : null, doctor_id: lead.doctor_id || null }, statuses),
      });
      onSaved(booking ? `سُجّل ${withAl(t.booking)} لـ${lead.name} يوم ${pick.day}` : `حُفظت حالة ${lead.name}`);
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
        <p className="hint">
          {lead.owner_name
            ? `يُسجَّل التغيير باسم ${lead.owner_name} (${t.rep} المسؤول عن ${withAl(t.client)})، كأنه هو من سجّله.`
            : `${withAl(t.client)} في ${t.pool}، فيُسجَّل التغيير باسمك.`}
        </p>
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

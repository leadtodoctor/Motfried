'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import type { LeadRow } from '../../lib/leads';
import type { LeadStatus as CompanyStatus } from '../../lib/campaigns';
import { initialPick, LeadStatusFields, pickBody, pickError, type StatusPick } from './LeadStatusFields';
import { withAl, type Terms } from '../../lib/terms';
import type { Campaign, Doctor, Service } from '../../lib/types';
import { canonicalPhone, nameError, phoneError } from '../../lib/validate';
import { ModalShell } from '../ui/ModalShell';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DatePicker';

export interface Rep {
  user_id: string;
  name: string;
}

/**
 * Add a lead by hand or correct one (the original's lead modal). The unit picks the campaigns; the reps offered
 * are those of the unit's team (or of no team), as the API requires. A number that belongs to another lead says so
 * and offers to open that lead instead.
 */
export function LeadForm({
  terms: t,
  lead,
  doctors,
  reps,
  services,
  statuses,
  onClose,
  onSaved,
  onOpenLead,
}: {
  terms: Terms;
  lead: LeadRow | null;
  doctors: Doctor[];
  reps: Rep[];
  services: Service[];
  /** The company's own lead statuses (settings → حالات العملاء). */
  statuses: CompanyStatus[];
  onClose: () => void;
  onSaved: (message: string) => void;
  onOpenLead: (id: number) => void;
}) {
  const active = doctors.filter((d) => d.active || d.id === lead?.doctor_id);
  const [doctorId, setDoctorId] = useState<number | ''>(lead?.doctor_id ?? (active.length === 1 ? active[0].id : ''));
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [form, setForm] = useState({
    name: lead?.name ?? '',
    phone: lead?.phone ?? '',
    whatsapp_phone: lead?.whatsapp_phone ?? '',
    alt_name: lead?.alt_name ?? '',
    alt_phone: lead?.alt_phone ?? '',
    campaign_id: lead ? String(lead.campaign_id) : '',
    owner_user_id: lead?.owner_user_id ?? '',
    service_id: lead?.service_id ? String(lead.service_id) : '',
    notes: lead?.notes ?? '',
  });
  // «كشف قديم»: the client was already examined; the visit is recorded on its own (past) day
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const [pastVisit, setPastVisit] = useState(false);
  const [visit, setVisit] = useState({ day: '', time: '12:00', case_name: '' });
  const [pick, setPick] = useState<StatusPick>(() => initialPick(lead));
  const [showAlt, setShowAlt] = useState(!!(lead?.alt_phone || lead?.alt_name));
  const [error, setError] = useState('');
  const [existing, setExisting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!doctorId) return setCampaigns([]);
    let live = true;
    setCampaigns(null);
    apiRequest<Campaign[]>(`/doctors/${doctorId}/campaigns`)
      .then((c) => {
        if (!live) return;
        setCampaigns(c);
        // keep the current campaign when it belongs to this unit, else the only one, else none
        setForm((f) => ({ ...f, campaign_id: c.some((x) => String(x.id) === f.campaign_id) ? f.campaign_id : c.length === 1 ? String(c[0].id) : '' }));
      })
      .catch(() => live && setCampaigns([]));
    return () => {
      live = false;
    };
  }, [doctorId]);

  const repOptions = reps;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problem =
      nameError(form.name, { required: true, label: `اسم ${withAl(t.client)}` }) ??
      phoneError(form.phone, { required: true }) ??
      phoneError(form.whatsapp_phone, { label: 'رقم الواتساب' }) ??
      (form.alt_name.trim() ? nameError(form.alt_name, { label: 'اسم صاحب الرقم الثاني' }) : null) ??
      phoneError(form.alt_phone, { label: 'الرقم الثاني' }) ??
      (form.alt_phone.trim() && canonicalPhone(form.alt_phone) === canonicalPhone(form.phone) ? 'الرقم الثاني يجب أن يختلف عن رقم الهاتف' : null);
    if (problem) return setError(problem);
    if (!form.campaign_id) return setError(`اختر ${withAl(t.unit)} و${withAl(t.campaign)}`);
    if (pastVisit && !visit.day) return setError(`اختر تاريخ ${withAl(t.visit)}`);
    if (!pastVisit) {
      const bad = pickError(pick, lead, t, statuses);
      if (bad) return setError(bad);
    }
    if (pastVisit && `${visit.day}T${visit.time || '12:00'}` > `${todayStr}T${new Date().toTimeString().slice(0, 5)}`) return setError(`تاريخ ${withAl(t.visit)} لازم يكون فات`);
    setBusy(true);
    setError('');
    setExisting(null);
    const opt = (v: string) => v.trim() || null;
    const body = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      whatsapp_phone: opt(form.whatsapp_phone),
      alt_name: opt(form.alt_name),
      alt_phone: opt(form.alt_phone),
      campaign_id: Number(form.campaign_id),
      owner_user_id: form.owner_user_id || null,
      service_id: form.service_id ? Number(form.service_id) : null,
      notes: opt(form.notes),
      ...(!pastVisit && pickBody(pick, lead, { service_id: form.service_id ? Number(form.service_id) : null, doctor_id: doctorId || null }, statuses)),
    };
    try {
      if (lead) await apiRequest(`/leads/${lead.id}`, { method: 'PATCH', body });
      else {
        const created = await apiRequest<{ id: number }>('/leads', { method: 'POST', body });
        if (pastVisit) {
          await savePastVisit(created.id);
          return onSaved(`أُضيف ${form.name.trim()} وسُجّل ${withAl(t.visit)} بتاريخ ${visit.day}`);
        }
      }
      onSaved(lead ? `حُفظ ${form.name.trim()}` : `أُضيف ${form.name.trim()}`);
    } catch (ex) {
      setBusy(false);
      if (ex instanceof ApiError && ex.code === 'PHONE_TAKEN') {
        setError('هذا الرقم مسجّل لعميل آخر.');
        const id = Number(ex.details.existing_lead_id) || null;
        setExisting(id && id !== lead?.id ? id : null);
        return;
      }
      setError(ex instanceof ApiError ? ex.message : 'حدثت مشكلة، حاول مرة أخرى');
    }
  }

  /** Records the past visit on a lead (just added, or the one that already has this number). */
  async function savePastVisit(leadId: number) {
    await apiRequest(`/leads/${leadId}/past-visit`, {
      method: 'POST',
      body: {
        visited_at: `${visit.day}T${visit.time || '12:00'}`,
        service_id: form.service_id ? Number(form.service_id) : null,
        doctor_id: doctorId || null,
        credit_user_id: form.owner_user_id || null,
        case_name: visit.case_name.trim() || null,
        notes: form.notes.trim() || null,
      },
    });
  }

  async function pastVisitOnExisting(id: number) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await savePastVisit(id);
      onSaved(`سُجّل ${withAl(t.visit)} بتاريخ ${visit.day} على ${withAl(t.client)} الموجود`);
    } catch (ex) {
      setBusy(false);
      setError(ex instanceof ApiError ? ex.message : 'حدثت مشكلة، حاول مرة أخرى');
    }
  }

  return (
    <ModalShell title={lead ? `تعديل ${lead.name}` : `${t.client} جديد`} onClose={onClose} wide busy={busy}>
      <form onSubmit={submit} noValidate className="lead-form">
        <div className="field">
          <label htmlFor="lead-name">الاسم</label>
          <input id="lead-name" type="text" maxLength={100} value={form.name} onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="lead-phone">الهاتف</label>
            <input id="lead-phone" type="tel" inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" maxLength={20} value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="lead-wa">واتساب (إذا مختلف)</label>
            <input id="lead-wa" type="tel" inputMode="tel" dir="ltr" placeholder="نفس الرقم" maxLength={20} value={form.whatsapp_phone} onChange={(e) => set('whatsapp_phone', e.target.value)} />
          </div>
        </div>
        {showAlt ? (
          <div className="lead-form-row">
            <div className="field">
              <label htmlFor="lead-alt-name">اسم صاحب الرقم الثاني</label>
              <input id="lead-alt-name" type="text" maxLength={255} value={form.alt_name} onChange={(e) => set('alt_name', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="lead-alt-phone">الرقم الثاني</label>
              <input id="lead-alt-phone" type="tel" inputMode="tel" dir="ltr" maxLength={20} value={form.alt_phone} onChange={(e) => set('alt_phone', e.target.value)} />
            </div>
          </div>
        ) : (
          <button type="button" className="link-btn lead-form-more" onClick={() => setShowAlt(true)}>
            + رقم آخر (قريب أو أحد أفراد الأسرة)
          </button>
        )}
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="lead-unit">{t.unit}</label>
            <Select id="lead-unit" value={doctorId} onChange={(e) => setDoctorId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">— اختر —</option>
              {active.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="field">
            <label htmlFor="lead-campaign">{t.campaign}</label>
            <Select id="lead-campaign" value={form.campaign_id} onChange={(e) => set('campaign_id', e.target.value)} disabled={!doctorId || campaigns === null}>
              <option value="">{campaigns === null ? 'جارٍ التحميل…' : campaigns.length ? '— اختر —' : `لا يوجد ${withAl(t.campaigns)}`}</option>
              {(campaigns ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="lead-owner">{t.rep}</label>
            <Select id="lead-owner" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
              <option value="">في {t.pool} (يسحبه أي عضو في الشركة)</option>
              {repOptions.map((r) => (
                <option key={r.user_id} value={r.user_id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </div>
          {services.length > 0 && (
            <div className="field">
              <label htmlFor="lead-service">{t.service}</label>
              <Select id="lead-service" value={form.service_id} onChange={(e) => set('service_id', e.target.value)}>
                <option value="">—</option>
                {services
                  .filter((s) => s.active || String(s.id) === form.service_id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </Select>
            </div>
          )}
        </div>
        {!pastVisit && <LeadStatusFields terms={t} statuses={statuses} lead={lead} pick={pick} onChange={setPick} />}
        {!lead && (
          <div className="field">
            <label className="hint" htmlFor="lead-past-visit">
              <input id="lead-past-visit" type="checkbox" checked={pastVisit} onChange={(e) => setPastVisit(e.target.checked)} /> {t.visit} تم بالفعل (تسجيل {t.visit} قديم بتاريخه)
            </label>
          </div>
        )}
        {!lead && pastVisit && (
          <div className="lead-form-row">
            <div className="field">
              <label htmlFor="lead-visit-day">تاريخ {withAl(t.visit)}</label>
              <DateField id="lead-visit-day" max={todayStr} value={visit.day} onChange={(day) => setVisit((v) => ({ ...v, day }))} />
            </div>
            <div className="field">
              <label htmlFor="lead-visit-time">الساعة</label>
              <input id="lead-visit-time" type="time" dir="ltr" value={visit.time} onChange={(e) => setVisit((v) => ({ ...v, time: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor="lead-visit-case">اسم {withAl(t.case)} (لو غير {withAl(t.client)})</label>
              <input id="lead-visit-case" type="text" maxLength={200} value={visit.case_name} onChange={(e) => setVisit((v) => ({ ...v, case_name: e.target.value }))} />
            </div>
          </div>
        )}
        {!lead && pastVisit && (
          <p className="hint">يُسجَّل {withAl(t.visit)} كأنه تم في يومه: يظهر في التقارير والحسابات بتاريخه، ويُحسب لـ{form.owner_user_id ? `${withAl(t.rep)} المختار` : 'حسابك'}.</p>
        )}
        <div className="field">
          <label htmlFor="lead-notes">ملاحظات</label>
          <textarea id="lead-notes" rows={2} maxLength={5000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
        <p className="error" role="alert">
          {error}{' '}
          {existing && (
            <button type="button" className="link-btn" onClick={() => onOpenLead(existing)}>
              افتح {withAl(t.client)} هذا
            </button>
          )}
          {existing && pastVisit && visit.day && (
            <>
              {' · '}
              <button type="button" className="link-btn" onClick={() => pastVisitOnExisting(existing)} disabled={busy}>
                سجّل {withAl(t.visit)} القديم عليه
              </button>
            </>
          )}
        </p>
        <div className="modal-actions">
          <button type="submit" className="primary" disabled={busy}>
            {lead ? 'حفظ' : 'إضافة'}
          </button>
          <button type="button" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

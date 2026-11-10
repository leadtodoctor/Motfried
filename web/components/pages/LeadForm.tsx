'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { LEAD_STATUSES, statusLabel, type LeadRow } from '../../lib/leads';
import { withAl, type Terms } from '../../lib/terms';
import type { Campaign, Doctor, Service } from '../../lib/types';
import { ModalShell } from '../ui/ModalShell';

export interface Rep {
  user_id: string;
  name: string;
  team_id: number | null;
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
  onClose,
  onSaved,
  onOpenLead,
}: {
  terms: Terms;
  lead: LeadRow | null;
  doctors: Doctor[];
  reps: Rep[];
  services: Service[];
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
    status: lead?.status ?? 'new',
    notes: lead?.notes ?? '',
  });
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

  const unitTeam = doctors.find((d) => d.id === doctorId)?.team_id ?? null;
  const repOptions = reps.filter((r) => unitTeam === null || r.team_id === null || r.team_id === unitTeam);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!form.name.trim()) return setError(`اسم ${withAl(t.client)} مطلوب`);
    if (!form.phone.trim()) return setError('رقم الهاتف مطلوب');
    if (!form.campaign_id) return setError(`اختر ${withAl(t.unit)} و${withAl(t.campaign)}`);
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
      ...(lead && { status: form.status }),
    };
    try {
      if (lead) await apiRequest(`/leads/${lead.id}`, { method: 'PATCH', body });
      else await apiRequest('/leads', { method: 'POST', body });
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

  return (
    <ModalShell title={lead ? `تعديل ${lead.name}` : `${t.client} جديد`} onClose={onClose} wide busy={busy}>
      <form onSubmit={submit} noValidate className="lead-form">
        <div className="field">
          <label htmlFor="lead-name">الاسم</label>
          <input id="lead-name" type="text" maxLength={255} value={form.name} onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="lead-phone">الهاتف</label>
            <input id="lead-phone" type="tel" dir="ltr" placeholder="01xxxxxxxxx" maxLength={50} value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="lead-wa">واتساب (إذا مختلف)</label>
            <input id="lead-wa" type="tel" dir="ltr" placeholder="نفس الرقم" maxLength={50} value={form.whatsapp_phone} onChange={(e) => set('whatsapp_phone', e.target.value)} />
          </div>
        </div>
        {showAlt ? (
          <div className="lead-form-row">
            <div className="field">
              <label htmlFor="lead-alt-name">اسم صاحب الرقم التاني</label>
              <input id="lead-alt-name" type="text" maxLength={255} value={form.alt_name} onChange={(e) => set('alt_name', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="lead-alt-phone">الرقم التاني</label>
              <input id="lead-alt-phone" type="tel" dir="ltr" maxLength={50} value={form.alt_phone} onChange={(e) => set('alt_phone', e.target.value)} />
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
            <select id="lead-unit" value={doctorId} onChange={(e) => setDoctorId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">— اختر —</option>
              {active.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lead-campaign">{t.campaign}</label>
            <select id="lead-campaign" value={form.campaign_id} onChange={(e) => set('campaign_id', e.target.value)} disabled={!doctorId || campaigns === null}>
              <option value="">{campaigns === null ? 'جارٍ التحميل…' : campaigns.length ? '— اختر —' : `لا يوجد ${withAl(t.campaigns)}`}</option>
              {(campaigns ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="lead-form-row">
          <div className="field">
            <label htmlFor="lead-owner">{t.rep}</label>
            <select id="lead-owner" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
              <option value="">في المخزون (يسحبه أي عضو في الفريق)</option>
              {repOptions.map((r) => (
                <option key={r.user_id} value={r.user_id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          {services.length > 0 && (
            <div className="field">
              <label htmlFor="lead-service">{t.service}</label>
              <select id="lead-service" value={form.service_id} onChange={(e) => set('service_id', e.target.value)}>
                <option value="">—</option>
                {services
                  .filter((s) => s.active || String(s.id) === form.service_id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>
        {lead && (
          <div className="field">
            <label htmlFor="lead-status">الحالة</label>
            <select id="lead-status" value={form.status} onChange={(e) => set('status', e.target.value)}>
              {LEAD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s, t)}
                </option>
              ))}
            </select>
          </div>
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

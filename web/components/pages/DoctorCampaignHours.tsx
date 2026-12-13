'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/http';
import { withAl, type Terms } from '../../lib/terms';
import type { Campaign, Doctor } from '../../lib/types';
import { workHoursText } from '../../lib/work-hours';

/**
 * Per-campaign working hours of one doctor: empty means the campaign's bookings use the doctor's own hours. The app's
 * booking time reel lists 10-minute slots inside the hours that apply.
 */
export function DoctorCampaignHours({ doctor, terms: t, canEdit }: { doctor: Doctor; terms: Terms; canEdit: boolean }) {
  const campaigns = doctor.campaigns ?? [];
  if (!campaigns.length) return null;
  const own = workHoursText(doctor.work_start, doctor.work_end) ?? 'من 9:00 ص إلى 11:00 م (الافتراضي)';
  return (
    <section className="card dp">
      <div className="dp-head">
        <div>
          <h3>مواعيد الشغل لكل {t.campaign}</h3>
          <p className="hint" style={{ margin: 0 }}>اختياري: اتركها فارغة لتُستخدم مواعيد {withAl(t.unit)} ({own}).</p>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        {campaigns.map((c) => <Row key={c.id} campaign={c} canEdit={canEdit} />)}
      </div>
    </section>
  );
}

function Row({ campaign, canEdit }: { campaign: Campaign; canEdit: boolean }) {
  const [base, setBase] = useState({ start: campaign.work_start ?? '', end: campaign.work_end ?? '' });
  const [start, setStart] = useState(base.start);
  const [end, setEnd] = useState(base.end);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = start !== base.start || end !== base.end;

  async function save() {
    if (start && end && start >= end) return setMsg({ ok: false, text: 'وقت النهاية يجب أن يكون بعد وقت البداية' });
    setBusy(true);
    setMsg(null);
    try {
      await apiRequest(`/campaigns/${campaign.id}/info`, { method: 'PATCH', body: { workStart: start || null, workEnd: end || null } });
      setBase({ start, end });
      setMsg({ ok: true, text: 'تم الحفظ ✓' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'حدث خطأ' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 10 }}>
      <b style={{ minWidth: 160, flex: '1 1 160px' }}>{campaign.name}</b>
      <label className="field" style={{ margin: 0 }}>
        <span>من</span>
        <input type="time" dir="ltr" value={start} onChange={(e) => { setStart(e.target.value); setMsg(null); }} disabled={!canEdit || busy} />
      </label>
      <label className="field" style={{ margin: 0 }}>
        <span>إلى</span>
        <input type="time" dir="ltr" value={end} onChange={(e) => { setEnd(e.target.value); setMsg(null); }} disabled={!canEdit || busy} />
      </label>
      {canEdit && <button type="button" className="primary" onClick={save} disabled={busy || !dirty}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>}
      {msg && <span role={msg.ok ? 'status' : 'alert'} style={{ color: msg.ok ? 'var(--ok, #15803d)' : 'var(--danger, #b91c1c)' }}>{msg.text}</span>}
    </div>
  );
}

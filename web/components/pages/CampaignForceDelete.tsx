'use client';

import { useEffect, useId, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { ModalShell } from '../ui/ModalShell';

interface Plan { campaign: { id: number; name: string }; leads: number; bookings: number; sheets: number; setterLinks: number; doctors: string[] }

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');
const num = (v: number) => v.toLocaleString('ar-EG');

/**
 * «حذف نهائي» of a campaign that still has leads, sheets or doctors (CRM Admin only): shows what happens, then asks
 * for the campaign's name again. Leads are archived into «ليدز عامة» (restorable), sheets stop and go, doctors stay.
 */
export function CampaignForceDelete({ campaignId, word, onClose, onDone }: { campaignId: number; word: string; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<Plan>(`/campaigns/${campaignId}/delete-preview`).then(setPlan).catch((e) => setError(errText(e)));
  }, [campaignId]);

  async function confirm() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ archivedLeads: number; sheets: number }>(`/campaigns/${campaignId}/force`, { method: 'DELETE', body: { confirmName: typed } });
      onDone(`حُذفت «${plan.campaign.name}». ${num(r.archivedLeads)} ليد اتأرشفوا في «ليدز عامة» و${num(r.sheets)} شيت اتوقف واتحذف.`);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  const matches = !!plan && typed.trim() === plan.campaign.name.trim();

  return (
    <ModalShell title={plan ? `حذف «${plan.campaign.name}» نهائيًا` : `حذف ${word} نهائيًا`} onClose={onClose} busy={busy} wide>
      {!plan && !error && <p className="hint">جارٍ التحضير…</p>}
      {plan && (
        <>
          <p className="sub">لا يمكن التراجع عن حذف {word}. راجع ما سيحدث قبل التأكيد.</p>
          <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
            <li>{num(plan.leads)} ليد تتأرشف (تظهر في الأرشيف ضمن «ليدز عامة» ويمكن استرجاعها)، والمكالمات والتسجيلات عليها تفضل</li>
            {plan.bookings > 0 && <li>{num(plan.bookings)} حجز يفضل في الأرشيف مع الليدز</li>}
            {plan.sheets > 0 && <li>{num(plan.sheets)} شيت مربوط يتوقف ويُحذف ربطه</li>}
            {plan.doctors.length > 0 && <li>الأطباء ({plan.doctors.join('، ')}) لا يُحذفون، يتشال ربطهم بهذه {word} بس</li>}
            {plan.setterLinks > 0 && <li>{num(plan.setterLinks)} ربط Call Center بهذه {word} يتشال</li>}
          </ul>
          <label htmlFor={`${uid}-name`} style={{ display: 'block', marginTop: 16 }}>للتأكيد اكتب اسم {word}: <b>{plan.campaign.name}</b></label>
          <input id={`${uid}-name`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} />
        </>
      )}
      {error && <p className="cw-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" onClick={onClose} disabled={busy}>إلغاء</button>
        <button type="button" className="danger" onClick={confirm} disabled={busy || !matches}>{busy ? 'جارٍ الحذف…' : 'احذف نهائيًا'}</button>
      </div>
    </ModalShell>
  );
}

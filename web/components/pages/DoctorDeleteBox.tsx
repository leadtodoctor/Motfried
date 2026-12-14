'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { g, withAl } from '../../lib/terms';
import { ModalShell } from '../ui/ModalShell';
import { useTerms } from '../shell/TermsProvider';

interface DeletedCampaign { id: number; name: string; leads: number; bookings: number; sheets: number }
interface KeptCampaign { id: number; name: string; reason: string; otherDoctors: string[]; leadsArchived: number }
interface Plan {
  doctor: { id: number; name: string };
  deleted: DeletedCampaign[];
  kept: KeptCampaign[];
  totals: { leads: number; bookings: number; calls: number; recordings: number; sheets: number; uploads: number };
  leadsArchivedElsewhere: number;
  setterLinks: number;
  finance: { cases: number; collections: number; hasTerms: boolean };
}

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');
const num = (v: number) => v.toLocaleString('ar-EG');

/**
 * «حذف الدكتور نهائيًا» in the company's own word for the unit (حذف المشروع نهائيًا…), owner only: shows what goes
 * and what stays, then asks for the unit's name again.
 */
export function DoctorDeleteBox({ doctorId, doctorName }: { doctorId: number; doctorName: string }) {
  const router = useRouter();
  const t = useTerms();
  const unit = withAl(t.unit);
  const this_ = `${g(t.unit, 'هذا', 'هذه')} ${unit}`;
  const place = withAl(t.place);
  const uid = useId();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      setPlan(await apiRequest<Plan>(`/doctors/${doctorId}/delete-preview`));
      setTyped('');
      setOpen(true);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/doctors/${doctorId}`, { method: 'DELETE', body: { confirmName: typed } });
      router.replace('/doctors');
      router.refresh();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  const archived = plan ? plan.totals.leads + plan.leadsArchivedElsewhere : 0;
  const matches = typed.trim() === doctorName.trim();

  return (
    <section className="card dd-section" style={{ borderColor: 'var(--critical)' }}>
      <div className="dd-section-head">
        <h3 style={{ color: 'var(--critical)' }}>حذف {unit} نهائيًا</h3>
        <p>{`${g(t.unit, 'يُحذف', 'تُحذف')} ${unit} وكل حملة خاصة ${g(t.unit, 'به', 'بها')} ${g(t.unit, 'وحده', 'وحدها')}. ليدز ${unit} لا تُمسح: تتأرشف بكل مكالماتها وحجوزاتها ويمكن استرجاعها. الحملات التي تضم أكثر من ${t.unit} ${g(t.unit, 'واحد', 'واحدة')} لا تُحذف.`}</p>
      </div>
      {!open && error && <p className="cw-error" role="alert">{error}</p>}
      <button type="button" className="danger" onClick={start} disabled={busy}>{busy && !open ? 'جارٍ التحضير…' : `حذف ${unit} نهائيًا`}</button>

      {open && plan && (
        <ModalShell title={`حذف «${plan.doctor.name}» نهائيًا`} onClose={() => setOpen(false)} busy={busy} wide>
          <p className="sub">لا يمكن التراجع عن حذف {unit} والحملات. راجع ما سيحدث قبل التأكيد.</p>

          <h4 style={{ margin: '12px 0 6px' }}>حملات ستُحذف ({num(plan.deleted.length)})</h4>
          {plan.deleted.length ? (
            <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
              {plan.deleted.map((c) => (
                <li key={c.id}><b>{c.name}</b>: {num(c.leads)} ليد تتأرشف، {num(c.bookings)} حجز يفضل في الأرشيف، {num(c.sheets)} شيت يتوقف ويُحذف</li>
              ))}
            </ul>
          ) : <p className="hint" style={{ margin: 0 }}>لا توجد حملات خاصة ب{this_} {g(t.unit, 'وحده', 'وحدها')}.</p>}

          {plan.kept.length > 0 && (
            <>
              <h4 style={{ margin: '14px 0 6px' }}>حملات لن تُحذف ({num(plan.kept.length)})</h4>
              <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
                {plan.kept.map((c) => (
                  <li key={c.id}>
                    <b>{c.name}</b>: {c.reason}
                    {c.otherDoctors.length > 0 && <> (معه: {c.otherDoctors.join('، ')})</>}
                    {c.leadsArchived > 0 && <>. {num(c.leadsArchived)} ليد محجوز مع {this_} فيها يتأرشف، وباقي ليدز الحملة لا تتأثر</>}
                  </li>
                ))}
              </ul>
            </>
          )}

          <h4 style={{ margin: '14px 0 6px' }}>الملخص</h4>
          <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
            <li>{num(archived)} ليد تتأرشف (تظهر في الأرشيف ضمن «ليدز عامة» ويمكن استرجاعها، بدون اسم {unit})</li>
            <li>المكالمات والحجوزات والتسجيلات على هذه الليدز تفضل كما هي</li>
            {plan.setterLinks > 0 && <li>{num(plan.setterLinks)} ربط {t.rep} ب{unit} أو {g(t.unit, 'حملاته', 'حملاتها')} يتشال</li>}
            {plan.finance.cases > 0 && <li>{num(plan.finance.cases)} حالة في الحسابات تفضل باسم {place} مكتوب، فمرتبات وبونص الموظفين لا تتغير</li>}
            {(plan.finance.hasTerms || plan.finance.collections > 0) && <li>عقد {place}{plan.finance.collections > 0 ? ` و${num(plan.finance.collections)} تحصيل مسجّل` : ''} يُحذف من حسابات {t.places}</li>}
          </ul>

          <label htmlFor={`${uid}-name`} style={{ display: 'block', marginTop: 16 }}>للتأكيد اكتب اسم {unit}: <b>{plan.doctor.name}</b></label>
          <input id={`${uid}-name`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} />
          {error && <p className="cw-error" role="alert">{error}</p>}

          <div className="modal-actions">
            <button type="button" onClick={() => setOpen(false)} disabled={busy}>إلغاء</button>
            <button type="button" className="danger" onClick={confirm} disabled={busy || !matches}>{busy ? 'جارٍ الحذف…' : 'احذف نهائيًا'}</button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}

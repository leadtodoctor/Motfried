'use client';

import { useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { callPolicyProblem, describePolicy, type CallPolicyForm, type CallPolicySettings } from '../../lib/call-policy';
import { useToasts } from '../ui/useToasts';
import { Select } from '../ui/Select';

const HOURS = Array.from({ length: 25 }, (_, h) => h);
/** 12-hour clock in Arabic: 0 and 24 are midnight, 12 is noon. */
const hourLabel = (h: number) => {
  const period = h === 0 || h === 24 ? 'منتصف الليل' : h < 12 ? 'صباحًا' : h === 12 ? 'ظهرًا' : 'مساءً';
  return `${h % 12 || 12}:00 ${period}`;
};

const toForm = (s: CallPolicySettings): CallPolicyForm => ({
  callsPerDay: String(s.callsPerDay),
  windowDays: String(s.windowDays),
  finalAction: s.finalAction,
  releaseAfterDays: String(s.releaseAfterDays),
  openHour: String(s.openHour),
  closeHour: String(s.closeHour),
  retentionDays: String(s.unmatchedRetentionDays ?? 0),
});

/**
 * سياسة المكالمات: how this company's call centre chases a lead. Every company sets its own: calls per day, how many
 * days a lead is chased, what happens after the last call and the WhatsApp message, and the hours reps may draw leads.
 */
export function CallPolicyView({ initial, canWrite }: { initial: CallPolicySettings; canWrite: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast, toasts } = useToasts();

  const set = (k: keyof CallPolicyForm, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const problem = callPolicyProblem(form, saved.limits);
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved));
  const preview = problem ? null : describePolicy(form);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || busy || problem) return setError(problem ?? '');
    setBusy(true);
    setError('');
    try {
      const next = await apiRequest<CallPolicySettings>('/settings/call-policy', {
        method: 'PUT',
        body: {
          callsPerDay: Number(form.callsPerDay),
          windowDays: Number(form.windowDays),
          finalAction: form.finalAction,
          releaseAfterDays: Number(form.releaseAfterDays),
          openHour: Number(form.openHour),
          closeHour: Number(form.closeHour),
          unmatchedRetentionDays: Number(form.retentionDays?.trim() || 0),
        },
      });
      setSaved(next);
      setForm(toForm(next));
      toast('حُفظت سياسة المكالمات', 'good');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  const L = saved.limits;
  return (
    <form onSubmit={save} noValidate>
      {!canWrite && <p className="hint">الاشتراك منتهٍ: يمكنك الاطلاع على السياسة فقط.</p>}
      <fieldset disabled={!canWrite || busy} className="settings-fieldset">
        <section>
          <h3>مواعيد العمل</h3>
          <div className="card settings-card policy-hours">
            <div className="field">
              <label htmlFor="cp-open">يبدأ العمل من</label>
              <Select id="cp-open" value={form.openHour} onChange={(e) => set('openHour', e.target.value)}>
                {HOURS.slice(0, 24).map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="field">
              <label htmlFor="cp-close">ينتهي العمل عند</label>
              <Select id="cp-close" value={form.closeHour} onChange={(e) => set('closeHour', e.target.value)}>
                {HOURS.slice(1).map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="settings-hint">
              بتوقيت القاهرة. خارج هذه المواعيد لا يستطيع الـ Call Center سحب ليدز، ولا الاتصال من التطبيق، ولا تسجيل نتائج المكالمات. بعد ساعة الانتهاء
              تُقبل النتائج نصف ساعة فقط لإنهاء آخر مكالمة، والنتائج المحفوظة على الهاتف وقت انقطاع الإنترنت تُقبل إن سُجّلت داخل المواعيد. الحساب «بلا قيود» مستثنى.
            </div>
          </div>
        </section>

        <section>
          <h3>عدد المكالمات على الليد الواحد</h3>
          <div className="card settings-card policy-grid">
            <div className="field">
              <label htmlFor="cp-calls">مكالمات في اليوم</label>
              <input id="cp-calls" type="number" inputMode="numeric" min={L.callsPerDay.min} max={L.callsPerDay.max} value={form.callsPerDay} onChange={(e) => set('callsPerDay', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cp-days">أيام المتابعة</label>
              <input id="cp-days" type="number" inputMode="numeric" min={L.windowDays.min} max={L.windowDays.max} value={form.windowDays} onChange={(e) => set('windowDays', e.target.value)} />
            </div>
            <div className="settings-hint">اليوم هنا هو يوم اتصل فيه الموظف بالليد فعلًا، لا يوم تقويمي. لما تخلص مكالمات اليوم لليد يُقفل زر الاتصال له في التطبيق حتى اليوم التالي. بعد آخر مكالمة يرسل الموظف رسالة واتساب، ثم تُنفَّذ الخطوة الأخيرة.</div>
          </div>
        </section>

        <section>
          <h3>بعد آخر مكالمة والواتساب</h3>
          <div className="card settings-card">
            <label className={`policy-choice${form.finalAction === 'unreachable' ? ' selected' : ''}`}>
              <input type="radio" name="final" checked={form.finalAction === 'unreachable'} onChange={() => set('finalAction', 'unreachable')} />
              <span>
                <strong>يُغلق «تعذّر الوصول»</strong>
                <small>يُسجَّل الليد كمغلق ولا يُسحب مرة أخرى.</small>
              </span>
            </label>
            <label className={`policy-choice${form.finalAction === 'release' ? ' selected' : ''}`}>
              <input type="radio" name="final" checked={form.finalAction === 'release'} onChange={() => set('finalAction', 'release')} />
              <span>
                <strong>يعود للسحب لاحقًا</strong>
                <small>لا يُغلق. بعد مدة بلا مكالمات يرجع للمخزون بمتابعة جديدة، ويستطيع موظف سحبه والاتصال به مرة أخرى.</small>
              </span>
            </label>
            {form.finalAction === 'release' && (
              <div className="field policy-release">
                <label htmlFor="cp-release">يعود للسحب بعد (أيام من آخر مكالمة)</label>
                <input id="cp-release" type="number" inputMode="numeric" min={L.releaseAfterDays.min} max={L.releaseAfterDays.max} value={form.releaseAfterDays} onChange={(e) => set('releaseAfterDays', e.target.value)} />
              </div>
            )}
          </div>
        </section>

        <section>
          <h3>الاحتفاظ بالمكالمات</h3>
          <div className="card settings-card">
            <div className="field">
              <label htmlFor="cp-retention">تُحذف المكالمات مع أرقام ليست ليدز بعد (أيام)</label>
              <input
                id="cp-retention"
                type="number"
                inputMode="numeric"
                min={L.unmatchedRetentionDays?.min ?? 0}
                max={L.unmatchedRetentionDays?.max ?? 365}
                value={form.retentionDays ?? '0'}
                onChange={(e) => set('retentionDays', e.target.value)}
              />
            </div>
            <div className="settings-hint">
              0 = تُحفظ كل المكالمات دائمًا. أي رقم آخر: المكالمات التي لم تُطابق ليدًا (وليس لها تسجيل) تُحذف نهائيًا بعد هذه المدة، ولا يستطيع الهاتف رفعها مرة أخرى. مكالمات الليدز لا تُحذف أبدًا لأنها جزء من سجل العمل.
            </div>
          </div>
        </section>

        <section>
          <h3>ملخص</h3>
          <div className="card settings-card policy-summary" aria-live="polite">
            {preview ? preview.map((line) => <p key={line}>{line}</p>) : <p className="policy-error">{problem}</p>}
          </div>
        </section>

        {error && <p className="form-error" role="alert">{error}</p>}
        {canWrite && (
          <div className="settings-actions">
            <button type="submit" className="primary" disabled={busy || !dirty || !!problem}>
              {busy ? 'جاري الحفظ…' : 'حفظ السياسة'}
            </button>
          </div>
        )}
      </fieldset>
      {toasts}
    </form>
  );
}

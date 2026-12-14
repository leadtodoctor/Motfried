'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useId, useState, type ReactNode } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { DOCTOR_SPECIALTIES, OTHER_SPECIALTY, OTHER_SPECIALTY_LABEL, specialtyChoice } from '../../lib/specialties';
import { Select } from '../ui/Select';
import { examplesFor } from '../../lib/examples';
import { withAl, type Terms } from '../../lib/terms';
import type { Doctor } from '../../lib/types';
import { nameError, phoneError, urlError } from '../../lib/validate';

const EASE = [0.23, 1, 0.32, 1] as const;

type Key = 'name' | 'specialty' | 'experience' | 'bio' | 'phone' | 'whatsapp' | 'city' | 'address' | 'maps_url' | 'hours' | 'work_start' | 'work_end' | 'facebook_url' | 'instagram_url';
const KEYS: Key[] = ['name', 'specialty', 'experience', 'bio', 'phone', 'whatsapp', 'city', 'address', 'maps_url', 'hours', 'work_start', 'work_end', 'facebook_url', 'instagram_url'];


/**
 * A doctor's (or agent's, consultant's…) profile in the company's own word: name, specialty, experience, a description,
 * phone and WhatsApp, and where and when to find them. Saved in one go; only what changed is sent.
 */
export function DoctorProfileForm({ doctor, terms: t, industry, canEdit }: { doctor: Doctor; terms: Terms; industry: string; canEdit: boolean }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const uid = useId();
  const initial = Object.fromEntries(KEYS.map((k) => [k, String((doctor as unknown as Record<string, unknown>)[k] ?? '')])) as Record<Key, string>;
  const [base, setBase] = useState(initial);
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [saved, setSaved] = useState(false);
  const changed = KEYS.filter((k) => v[k].trim() !== base[k].trim());
  const set = (k: Key) => (e: { target: { value: string } }) => { setV((s) => ({ ...s, [k]: e.target.value })); setSaved(false); };
  // a medical company picks the specialty from the list, or «تخصص آخر» to type one; other industries type it
  const listed = industry === 'clinic';
  const [choice, setChoice] = useState(() => specialtyChoice(initial.specialty));
  const pickSpecialty = (value: string) => {
    setChoice(value);
    setV((s) => ({ ...s, specialty: value === OTHER_SPECIALTY ? (specialtyChoice(s.specialty) === OTHER_SPECIALTY ? s.specialty : '') : value }));
    setSaved(false);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const found: Partial<Record<Key, string>> = {};
    const put = (k: Key, m: string | null) => { if (m) found[k] = m; };
    put('name', nameError(v.name, { required: true, label: `اسم ${withAl(t.unit)}` }));
    put('phone', phoneError(v.phone));
    put('whatsapp', phoneError(v.whatsapp, { label: 'رقم الواتساب' }));
    put('facebook_url', urlError(v.facebook_url, { label: 'رابط فيسبوك' }));
    put('instagram_url', urlError(v.instagram_url, { label: 'رابط إنستجرام' }));
    put('maps_url', urlError(v.maps_url, { label: 'رابط الخريطة' }));
    if (v.work_start && v.work_end && v.work_start >= v.work_end) put('work_end', 'وقت النهاية يجب أن يكون بعد وقت البداية');
    setErrors(found);
    if (Object.keys(found).length) {
      setError('راجع الحقول المظللة بالأحمر');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(changed.map((k) => [k, v[k].trim() ? v[k].trim() : k === 'name' ? v[k] : null]));
      await apiRequest(`/doctors/${doctor.id}`, { method: 'PATCH', body });
      setBase({ ...v });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  const field = (k: Key, label: string, opts: { type?: string; dir?: 'ltr'; placeholder?: string; list?: string; wide?: boolean; area?: boolean; hint?: ReactNode } = {}) => (
    <div className={`field dp-field${opts.wide ? ' wide' : ''}${v[k].trim() !== base[k].trim() ? ' dirty' : ''}`}>
      <label htmlFor={`${uid}-${k}`}>{label}</label>
      {opts.area ? (
        <textarea id={`${uid}-${k}`} rows={4} value={v[k]} onChange={set(k)} placeholder={opts.placeholder} disabled={!canEdit} maxLength={3000} />
      ) : (
        <input
          id={`${uid}-${k}`}
          type={opts.type ?? 'text'}
          inputMode={opts.type === 'tel' ? 'tel' : undefined}
          dir={opts.dir}
          value={v[k]}
          onChange={(e) => { set(k)(e); if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest); }}
          placeholder={opts.placeholder}
          list={opts.list}
          disabled={!canEdit}
          maxLength={opts.type === 'tel' ? 20 : 500}
          aria-invalid={errors[k] ? true : undefined}
        />
      )}
      {errors[k] ? <div className="field-error" role="alert">{errors[k]}</div> : opts.hint && <small className="dp-hint">{opts.hint}</small>}
    </div>
  );

  const group = (title: string, i: number, children: ReactNode) => (
    <motion.fieldset className="dp-group" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: i * 0.06, ease: EASE }}>
      <legend>{title}</legend>
      <div className="dp-grid">{children}</div>
    </motion.fieldset>
  );

  return (
    <form className="card dp" onSubmit={save} noValidate>
      <div className="dp-head">
        <div>
          <h3>بيانات {withAl(t.unit)}</h3>
          <p className="hint" style={{ margin: 0 }}>تظهر للفريق، ويُستخدم الاسم ورقم الواتساب في رسائل العملاء.</p>
        </div>
        <span className="dp-avatar" aria-hidden="true">{(v.name.trim()[0] ?? '؟').toUpperCase()}</span>
      </div>

      {group('الأساسية', 0, (
        <>
          {field('name', `اسم ${withAl(t.unit)}`, { placeholder: `مثال: ${examplesFor(industry).unitName}` })}
          {listed ? (
            <>
              <div className={`field dp-field${choice !== specialtyChoice(base.specialty) ? ' dirty' : ''}`}>
                <label htmlFor={`${uid}-specialty-pick`}>التخصص</label>
                <Select id={`${uid}-specialty-pick`} value={choice} onChange={(e) => pickSpecialty(e.target.value)} disabled={!canEdit}>
                  <option value="">اختر التخصص</option>
                  {DOCTOR_SPECIALTIES.map((s) => <option key={s} value={s}>{s}</option>)}
                  <option value={OTHER_SPECIALTY}>{OTHER_SPECIALTY_LABEL}</option>
                </Select>
              </div>
              {choice === OTHER_SPECIALTY && field('specialty', 'اسم التخصص', { placeholder: 'مثال: زراعة الشعر' })}
            </>
          ) : (
            field('specialty', 'التخصص', { placeholder: `مثال: ${examplesFor(industry).specialty}` })
          )}
          {field('experience', 'الخبرة', { placeholder: 'مثال: 15 سنة' })}
          {field('bio', 'نبذة ووصف', { area: true, wide: true, placeholder: `اكتب نبذة قصيرة عن ${withAl(t.unit)}: الشهادات، الخبرات، ما يميّزه…` })}
        </>
      ))}

      {group('التواصل', 1, (
        <>
          {field('phone', 'رقم الهاتف', { type: 'tel', dir: 'ltr', placeholder: '01xxxxxxxxx' })}
          {field('whatsapp', 'رقم الواتساب', { type: 'tel', dir: 'ltr', placeholder: '01xxxxxxxxx', hint: v.whatsapp.trim() ? <a href={`https://wa.me/${v.whatsapp.replace(/\D/g, '').replace(/^0/, '20')}`} target="_blank" rel="noreferrer">تجربة فتح المحادثة ↗</a> : null })}
          {field('facebook_url', 'فيسبوك', { dir: 'ltr', placeholder: 'https://facebook.com/…' })}
          {field('instagram_url', 'إنستجرام', { dir: 'ltr', placeholder: 'https://instagram.com/…' })}
        </>
      ))}

      {group('المكان والمواعيد', 2, (
        <>
          {field('city', 'المدينة', { placeholder: 'مثال: قنا' })}
          {field('address', 'العنوان', { placeholder: 'العنوان بالتفصيل' })}
          {field('maps_url', 'رابط الخريطة', { dir: 'ltr', placeholder: 'https://maps.google.com/…' })}
          {field('hours', 'مواعيد العمل', { placeholder: 'مثال: يوميًا من 4 م إلى 10 م عدا الجمعة' })}
          {field('work_start', 'مواعيد الشغل: من', { type: 'time', dir: 'ltr', hint: 'أوقات الحجز في التطبيق تبدأ من هنا (كل 10 دقائق)' })}
          {field('work_end', 'مواعيد الشغل: إلى', { type: 'time', dir: 'ltr', hint: 'إن تُركت فارغة: من 9 ص إلى 11 م' })}
        </>
      ))}

      <AnimatePresence>
        {error && (
          <motion.p className="cw-error" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      {canEdit && (
        <div className="dp-foot">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={saved ? 's' : changed.length ? 'c' : 'n'} className={`dp-state${saved ? ' ok' : ''}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}>
              {saved ? 'تم حفظ البيانات ✓' : changed.length ? `${changed.length} تعديل غير محفوظ` : 'كل البيانات محفوظة'}
            </motion.span>
          </AnimatePresence>
          <div style={{ display: 'flex', gap: 8 }}>
            {changed.length > 0 && <button type="button" className="cw-btn-ghost" onClick={() => { setV(base); setError(null); }} disabled={busy}>تراجع</button>}
            <motion.button type="submit" className="primary cw-btn-main" disabled={busy || changed.length === 0} whileTap={{ scale: 0.97 }}>
              {busy ? 'جارٍ الحفظ…' : 'حفظ البيانات'}
            </motion.button>
          </div>
        </div>
      )}
    </form>
  );
}

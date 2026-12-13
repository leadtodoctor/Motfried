'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { g, withAl, withoutAl, type Terms } from '../../lib/terms';
import type { Doctor } from '../../lib/types';
import { workHoursText } from '../../lib/work-hours';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';
import { guideSignal } from '../../lib/guide-signal';
import { DOCTOR_SPECIALTIES, OTHER_SPECIALTY, OTHER_SPECIALTY_LABEL } from '../../lib/specialties';

const EASE = [0.23, 1, 0.32, 1] as const;

const PhoneIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
  </svg>
);
const ChatIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z" />
  </svg>
);

/**
 * The doctors page: one card per doctor (or branch, agent…) with its specialty and numbers. A doctor is stopped, never
 * deleted (the API keeps its history). Campaigns are made on the campaigns page, not here.
 */
export function DoctorsView({ terms: t, initial, canManage, industry = 'clinic' }: { terms: Terms; initial: Doctor[]; canManage: boolean; industry?: string }) {
  const reduce = useReducedMotion();
  const [doctors, setDoctors] = useState(initial);
  const [q, setQ] = useState('');
  const [showStopped, setShowStopped] = useState(false);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  // endings that agree with the company's word for the level (دكتور متوقف، عيادة متوقفة)
  const gu = (m: string, f: string) => g(t.unit, m, f);
  const reload = async () => setDoctors(await apiRequest<Doctor[]>('/doctors'));

  async function attempt(run: () => Promise<void>) {
    try {
      await run();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'حدثت مشكلة، حاول مرة أخرى', 'bad');
    }
  }

  async function addDoctor() {
    await openDialog({
      title: `${t.unit} ${gu('جديد', 'جديدة')}`,
      confirmLabel: 'إضافة',
      fields: [
        { name: 'name', label: `اسم ${withAl(t.unit)}`, required: true },
        ...(industry === 'clinic'
          ? [
              {
                name: 'specialty',
                label: 'التخصص',
                type: 'select' as const,
                value: '',
                options: [{ value: '', label: 'اختر التخصص' }, ...DOCTOR_SPECIALTIES.map((s) => ({ value: s, label: s })), { value: OTHER_SPECIALTY, label: OTHER_SPECIALTY_LABEL }],
              },
              { name: 'specialty_other', label: 'اسم التخصص', placeholder: 'مثال: زراعة الشعر', required: true, maxLength: 150, showWhen: { field: 'specialty', value: OTHER_SPECIALTY } },
            ]
          : [{ name: 'specialty', label: 'التخصص', placeholder: 'مثال: وحدات سكنية في التجمع' }]),
        { name: 'phone', label: 'رقم الهاتف', type: 'tel', placeholder: '01xxxxxxxxx' },
        { name: 'whatsapp', label: 'رقم الواتساب', type: 'tel', placeholder: '01xxxxxxxxx', hint: `باقي البيانات (الخبرة، الوصف، العنوان…) من صفحة ${withAl(t.unit)} بعد الإضافة` },
      ],
      submit: async (v) => {
        const opt = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
        const specialty = v.specialty === OTHER_SPECIALTY ? v.specialty_other : v.specialty;
        await apiRequest('/doctors', { method: 'POST', body: { name: v.name, specialty: opt(specialty), phone: opt(v.phone), whatsapp: opt(v.whatsapp) } });
        guideSignal('unit-created');
        toast(`${gu('أُضيف', 'أُضيفت')} ${v.name}`, 'good');
        await reload();
      },
    });
  }

  async function setActive(d: Doctor, active: boolean) {
    const ok = await confirmDialog(active ? `تفعيل ${d.name} مجددًا` : `إيقاف ${d.name}`, {
      sub: active
        ? `سيعود يظهر في الفلاتر والرفع والربط، و${t.leads} التي في ${t.pool} تُسحب مجددًا.`
        : 'سيختفي من الفلاتر والرفع والربط، ومخزونه لن يُسحب. عملاؤه وحجوزاته وتاريخه تبقى كما هي.',
      confirmLabel: active ? 'فعّل' : 'أوقف',
      danger: !active,
    });
    if (!ok) return;
    await attempt(async () => {
      await apiRequest(`/doctors/${d.id}`, { method: 'PATCH', body: { active } });
      toast(active ? `عاد ${d.name}` : `أُوقف ${d.name}`, 'good');
      await reload();
    });
  }

  const needle = q.trim();
  const stopped = doctors.filter((d) => d.active === false);
  const shown = doctors
    .filter((d) => showStopped || d.active !== false)
    .filter((d) => !needle || [d.name, d.specialty, d.city, d.phone, d.whatsapp].some((x) => x && x.includes(needle)));

  return (
    <section className="dl">
      <div className="dl-head">
        <div>
          <h3>{t.units}</h3>
          <p className="hint" style={{ margin: 0 }}>بيانات كل {t.unit} ورسائله الجاهزة وصفحته الخاصة. {t.campaigns} ومصادر الليدز تُدار من صفحة «{t.campaigns}».</p>
        </div>
        {canManage && (
          <motion.button type="button" className="primary dl-add" data-guide="add-unit" onClick={addDoctor} whileTap={{ scale: 0.97 }}>
            + {t.unit} {gu('جديد', 'جديدة')}
          </motion.button>
        )}
      </div>

      {doctors.length > 0 && (
        <div className="dl-tools">
          {doctors.length > 4 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`ابحث بالاسم أو التخصص أو الرقم`} aria-label={`بحث في ${withAl(t.units)}`} />}
          {stopped.length > 0 && (
            <label className="dl-toggle">
              <input type="checkbox" checked={showStopped} onChange={(e) => setShowStopped(e.target.checked)} />
              <span>إظهار {gu('المتوقفين', 'المتوقفات')} ({stopped.length})</span>
            </label>
          )}
        </div>
      )}

      {doctors.length === 0 ? (
        <div className="empty">
          <strong>لا يوجد {withoutAl(t.units)} بعد</strong>أضف أول {t.unit} ببياناته، ثم اربطه بحملة من صفحة «{t.campaigns}».
        </div>
      ) : shown.length === 0 ? (
        <div className="empty"><strong>لا توجد نتائج</strong>جرّب كلمة بحث أخرى.</div>
      ) : (
        <motion.div className="dl-grid" layout>
          <AnimatePresence initial={false}>
            {shown.map((d, i) => {
              const off = d.active === false;
              return (
                <motion.article
                  key={d.id}
                  layout
                  className={`dl-card${off ? ' off' : ''}`}
                  initial={reduce ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ duration: 0.3, delay: Math.min(i, 12) * 0.035, ease: EASE }}
                  whileHover={reduce ? undefined : { y: -3 }}
                >
                  <div className="dl-top">
                    <span className="dl-avatar" aria-hidden="true">{d.name.trim()[0] ?? '؟'}</span>
                    <div className="dl-id">
                      <b>{d.name}</b>
                      {d.specialty && <span className="dl-spec">{d.specialty}</span>}
                    </div>
                    {off ? <span className="dl-pill off">{gu('متوقف', 'متوقفة')}</span> : <span className="dl-pill">{d.campaigns_count ?? 0} {t.campaign}</span>}
                  </div>

                  {(d.phone || d.whatsapp || d.city || d.work_start || d.work_end) && (
                    <div className="dl-meta">
                      {d.phone && <span dir="ltr"><PhoneIcon />{d.phone}</span>}
                      {d.whatsapp && d.whatsapp !== d.phone && <span dir="ltr"><ChatIcon />{d.whatsapp}</span>}
                      {d.city && <span>{d.city}</span>}
                      {(d.work_start || d.work_end) && <span title="مواعيد الشغل">الشغل {workHoursText(d.work_start, d.work_end)}</span>}
                    </div>
                  )}

                  {canManage && (
                    <div className="dl-actions">
                      {off ? (
                        <button type="button" className="primary" onClick={() => setActive(d, true)}>إعادة التفعيل</button>
                      ) : (
                        <>
                          <Link href={`/doctors/${d.id}`} className="btn primary">صفحة {withAl(t.unit)}</Link>
                          <button type="button" className="cw-btn-ghost danger" title={`${withAl(t.unit)} توقف عن العمل معنا: يختفي من كل مكان ويبقى تاريخه`} onClick={() => setActive(d, false)}>
                            إيقاف
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </motion.article>
              );
            })}
          </AnimatePresence>
        </motion.div>
      )}
      {dialog}
      {toasts}
    </section>
  );
}

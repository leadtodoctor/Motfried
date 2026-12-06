'use client';

import { motion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import type { CampaignRow } from '../../lib/campaigns';
import { withAl, type Terms } from '../../lib/terms';

const EASE = [0.23, 1, 0.32, 1] as const;

/** Copies the campaign's registration link, to send to a lead or put in an ad. */
function CopyFormLink({ url }: { url: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setState('done'); } catch { setState('fail'); }
    setTimeout(() => setState('idle'), 1800);
  };
  return <button type="button" className="btn" onClick={copy} title={url}>{state === 'done' ? 'تم النسخ ✓' : state === 'fail' ? 'تعذّر النسخ' : 'نسخ رابط التسجيل'}</button>;
}

/** الحملات: every campaign with its doctors, service, leads and results link; a new one starts the wizard. */
export function CampaignsView({ terms: t, rows, canManage }: { terms: Terms; rows: CampaignRow[]; canManage: boolean }) {
  const doctorsOf = (c: CampaignRow) => (c.allDoctors ? `جميع ${withAl(t.units)}` : c.doctorName ? c.doctorName : `${c.doctorCount} ${c.doctorCount > 2 ? t.units : t.unit}`);
  return (
    <section>
      <div className="section-head">
        <h3>{t.campaigns}</h3>
        {canManage && (
          <Link href="/campaigns/new" className="btn primary" data-guide="new-campaign">
            + إنشاء {t.campaign} جديدة
          </Link>
        )}
      </div>
      <p className="hint">أنشئ {withAl(t.campaign)} خطوة بخطوة: الخدمة، {withAl(t.units)}، الرسائل، الـ Call Center، مصدر الليدز، ثم رابط تسجيل الليدز ورابط النتائج.</p>
      {rows.length === 0 ? (
        <div className="empty">
          <strong>لا توجد {t.campaigns} بعد</strong>ابدأ بإنشاء أول {t.campaign} لربط مصدر الليدز ومتابعة النتائج.
        </div>
      ) : (
        <div className="cw-list">
          {rows.map((c, i) => (
            <motion.div key={c.id} className="card cw-row" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: Math.min(i, 12) * 0.04, ease: EASE }} whileHover={{ y: -2 }}>
              <div className="cw-row-main">
                <b>{c.name}</b>
                <small>
                  {c.serviceName ?? `بدون ${t.service}`} · {c.doctorId === null && !c.allDoctors && c.doctorCount === 0 ? `لم يُحدَّد ${withAl(t.units)} بعد` : doctorsOf(c)}
                </small>
              </div>
              <div className="cw-row-stats">
                <span><b>{c.leads.toLocaleString('ar-EG-u-nu-latn')}</b> ليد</span>
                <span><b>{c.sheets}</b> شيت</span>
                {c.form && <span className={`pill ${c.form.enabled ? 'good' : 'muted'}`}>{c.form.enabled ? 'رابط التسجيل مفعّل' : 'رابط التسجيل متوقف'}</span>}
                <span className={`pill ${c.portal === 'on' ? 'good' : 'muted'}`}>{c.portal === 'on' ? 'رابط النتائج مفعّل' : c.portal === 'off' ? 'رابط النتائج متوقف' : 'بدون رابط نتائج'}</span>
              </div>
              {canManage && (
                <div className="cw-row-actions">
                  {c.form?.enabled && <CopyFormLink url={c.form.url} />}
                  <Link href={`/upload?campaign=${c.id}`} className="btn primary" data-guide="add-leads">
                    + إضافة ليدز
                  </Link>
                  {!c.isGeneral && (
                    <Link href={`/campaigns/${c.id}`} className="btn" data-guide="manage-campaign">
                      إدارة
                    </Link>
                  )}
                </div>
              )}
            </motion.div>
          ))}
        </div>
      )}
    </section>
  );
}

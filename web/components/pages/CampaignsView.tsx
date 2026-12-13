'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { CampaignRow } from '../../lib/campaigns';
import { apiRequest } from '../../lib/http';
import { withAl, type Terms } from '../../lib/terms';
import { askConfirm } from '../ui/ConfirmHost';
import { CampaignForceDelete } from './CampaignForceDelete';
import { Select } from '../ui/Select';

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

type Filter = 'all' | 'active' | 'inactive' | 'noSheet' | 'noForm';

/** Active or inactive as the company marks it with the campaign's toggle. */
const isActive = (c: CampaignRow) => c.active !== false;

const FILTERS: [Filter, string, (c: CampaignRow) => boolean][] = [
  ['all', 'الكل', () => true],
  ['active', 'النشطة', isActive],
  ['inactive', 'غير النشطة', (c) => !isActive(c)],
  ['noSheet', 'بدون شيت', (c) => c.sheets === 0],
  ['noForm', 'بدون فورم', (c) => !c.form],
];

/** الحملات: every campaign with its doctors, service, leads and results link; a new one starts the wizard. */
export function CampaignsView({ terms: t, rows, canManage }: { terms: Terms; rows: CampaignRow[]; canManage: boolean }) {
  const router = useRouter();
  const [moving, setMoving] = useState<number | null>(null);
  const [note, setNote] = useState<{ id: number; text: string; bad?: boolean } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [toggling, setToggling] = useState<number | null>(null);
  const [forcing, setForcing] = useState<CampaignRow | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);

  async function toggleActive(c: CampaignRow) {
    setToggling(c.id);
    try {
      await apiRequest(`/campaigns/${c.id}/active`, { method: 'PUT', body: { active: !isActive(c) } });
      setNote(null);
      router.refresh();
    } catch (e) {
      setNote({ id: c.id, bad: true, text: e instanceof Error ? e.message : 'تعذّر تغيير الحالة' });
    } finally {
      setToggling(null);
    }
  }
  const shown = rows.filter((FILTERS.find(([k]) => k === filter) ?? FILTERS[0])[2]);

  async function remove(c: CampaignRow) {
    // leads or sheets still on it: the forced delete, confirmed by typing the campaign's name
    if (c.leads > 0 || c.sheets > 0) {
      setNote(null);
      setForcing(c);
      return;
    }
    if (!(await askConfirm(`حذف «${c.name}»؟`, { sub: `تُحذف ${withAl(t.campaign)} ورسائلها ورابط نتائجها وربط موظفي الـ Call Center بها. لا يمكن التراجع.`, confirmLabel: 'حذف' }))) return;
    try {
      await apiRequest(`/campaigns/${c.id}`, { method: 'DELETE' });
      setNote(null);
      router.refresh();
    } catch (e) {
      setNote({ id: c.id, bad: true, text: e instanceof Error ? e.message : 'تعذّر الحذف' });
    }
  }

  const doctorsOf = (c: CampaignRow) => (c.allDoctors ? `جميع ${withAl(t.units)}` : c.doctorName ? c.doctorName : `${c.doctorCount} ${c.doctorCount > 2 ? t.units : t.unit}`);
  return (
    <section>
      {forcing && (
        <CampaignForceDelete campaignId={forcing.id} word={t.campaign} onClose={() => setForcing(null)}
          onDone={(text) => { setForcing(null); setDeleted(text); router.refresh(); }} />
      )}
      {deleted && <p className="hint" role="status" style={{ color: 'var(--good)' }}>{deleted}</p>}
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
        <>
        <div className="cw-seg cw-filter" role="tablist" aria-label={`تصفية ${withAl(t.campaigns)}`}>
          {FILTERS.map(([k, label, test]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
              {filter === k && <motion.span layoutId="cw-filter-pill" className="cw-seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span>{label} ({rows.filter(test).length})</span>
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <div className="empty"><strong>لا توجد {t.campaigns} هنا</strong>لا توجد {t.campaigns} تطابق هذا الفلتر.</div>
        ) : (
        <div className="cw-list">
          {shown.map((c, i) => (
            <motion.div key={c.id} className="card cw-row" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: Math.min(i, 12) * 0.04, ease: EASE }} whileHover={{ y: -2 }}>
              <div className="cw-row-main">
                <b>{c.name}</b>
                <small>
                  {c.serviceName ?? `بدون ${t.service}`} · {c.doctorId === null && !c.allDoctors && c.doctorCount === 0 ? `لم يُحدَّد ${withAl(t.units)} بعد` : doctorsOf(c)}
                </small>
              </div>
              <div className="cw-row-stats">
                <span className={`pill ${isActive(c) ? 'good' : 'muted'}`}>{isActive(c) ? 'نشطة' : 'غير نشطة'}</span>
                <span><b>{c.leads.toLocaleString('ar-EG-u-nu-latn')}</b> ليد</span>
                <span><b>{c.sheets}</b> شيت</span>
                {c.form && <span className={`pill ${c.form.enabled ? 'good' : 'muted'}`}>{c.form.enabled ? 'رابط التسجيل مفعّل' : 'رابط التسجيل متوقف'}</span>}
                <span className={`pill ${c.portal === 'on' ? 'good' : 'muted'}`}>{c.portal === 'on' ? 'رابط النتائج مفعّل' : c.portal === 'off' ? 'رابط النتائج متوقف' : 'بدون رابط نتائج'}</span>
              </div>
              {canManage && (
                <div className="cw-row-actions">
                  <button type="button" className="btn" disabled={toggling === c.id} onClick={() => toggleActive(c)}>
                    {toggling === c.id ? 'جارٍ الحفظ…' : isActive(c) ? 'إيقاف' : 'تفعيل'}
                  </button>
                  {c.form?.enabled && <CopyFormLink url={c.form.url} />}
                  <Link href={`/upload?campaign=${c.id}`} className="btn primary" data-guide="add-leads">
                    + إضافة ليدز
                  </Link>
                  {!c.isGeneral && (
                    <Link href={`/campaigns/${c.id}`} className="btn" data-guide="manage-campaign">
                      إدارة
                    </Link>
                  )}
                  {(c.leads > 0 || c.sheets > 0) && (
                    <button type="button" className="btn" aria-expanded={moving === c.id} onClick={() => { setMoving(moving === c.id ? null : c.id); setNote(null); }}>نقل</button>
                  )}
                  {!c.isGeneral && (
                    <button type="button" className="btn" style={{ color: 'var(--critical)' }} onClick={() => remove(c)}>حذف</button>
                  )}
                </div>
              )}
              <AnimatePresence initial={false}>
                {moving === c.id && (
                  <MovePanel key="move" t={t} from={c} rows={rows} onDone={(text) => { setMoving(null); setNote({ id: c.id, text }); router.refresh(); }} />
                )}
              </AnimatePresence>
              {note?.id === c.id && <p className="hint" role={note.bad ? 'alert' : 'status'} style={{ flexBasis: '100%', margin: 0, color: note.bad ? 'var(--critical)' : 'var(--good)' }}>{note.text}</p>}
            </motion.div>
          ))}
        </div>
        )}
        </>
      )}
    </section>
  );
}

/** Moving a campaign's leads and/or sheets to another campaign, before deleting it or to merge two. */
function MovePanel({ t, from, rows, onDone }: { t: Terms; from: CampaignRow; rows: CampaignRow[]; onDone: (text: string) => void }) {
  const targets = rows.filter((r) => r.id !== from.id);
  const [to, setTo] = useState('');
  const [leads, setLeads] = useState(from.leads > 0);
  const [sheets, setSheets] = useState(from.sheets > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = targets.find((r) => String(r.id) === to);

  async function run() {
    if (!target || (!leads && !sheets)) return;
    const what = [leads && `${from.leads} ليد`, sheets && `${from.sheets} شيت`].filter(Boolean).join(' و');
    if (!(await askConfirm(`نقل ${what} من «${from.name}» إلى «${target.name}»؟`, { sub: 'تبقى الليدز مع موظفيها بكل مكالماتها وحجوزاتها، وتُحسب نتائجها لـ' + withAl(t.campaign) + ' الجديدة. الشيتات تُدخل ليداتها الجديدة هناك.', confirmLabel: 'نقل', danger: false }))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ leads: number; sheets: number }>(`/campaigns/${from.id}/move`, { method: 'POST', body: { toCampaignId: target.id, leads, sheets } });
      onDone(`نُقل ${r.leads} ليد و${r.sheets} شيت إلى «${target.name}».${from.isGeneral ? '' : ` يمكنك الآن حذف «${from.name}».`}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر النقل');
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div className="cw-move" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE }}>
      <div className="cw-move-inner">
        <label className="cw-move-to">
          <span>انقل إلى</span>
          <Select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">اختر {t.campaign}</option>
            {targets.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </label>
        <label className="cw-move-check"><input type="checkbox" checked={leads} disabled={from.leads === 0} onChange={(e) => setLeads(e.target.checked)} />الليدز ({from.leads})</label>
        <label className="cw-move-check"><input type="checkbox" checked={sheets} disabled={from.sheets === 0} onChange={(e) => setSheets(e.target.checked)} />الشيتات ({from.sheets})</label>
        <button type="button" className="btn primary" disabled={busy || !target || (!leads && !sheets)} onClick={run}>{busy ? 'جارٍ النقل…' : 'نقل'}</button>
      </div>
      {error && <p className="hint" role="alert" style={{ color: 'var(--critical)', margin: '6px 0 0' }}>{error}</p>}
    </motion.div>
  );
}

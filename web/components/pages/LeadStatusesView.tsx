'use client';

import { AnimatePresence, Reorder, motion, useDragControls, useReducedMotion } from 'motion/react';
import { useRef, useState } from 'react';
import type { LeadStatus, StatusKindInfo } from '../../lib/campaigns';
import { examplesFor } from '../../lib/examples';
import { ApiError, apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { useToasts } from '../ui/useToasts';
import { useIndustry } from '../shell/TermsProvider';

const EASE = [0.23, 1, 0.32, 1] as const;
const PALETTE = ['#059669', '#0d9488', '#2563eb', '#7c3aed', '#c026d3', '#db2777', '#b45309', '#b91c1c', '#475569'];
const KIND_COLOR: Record<string, string> = {
  very_interested: '#059669', interested: '#0d9488', follow_up: '#7c3aed', no_answer: '#b45309', unreachable: '#475569', not_interested: '#b91c1c', won: '#2563eb',
};

interface Row extends LeadStatus { key: number }

/**
 * حالات العملاء: the company's own statuses. The Setter sees the active ones, in this order, at the end of every call;
 * each one's type decides what the system does with the lead, and the campaign results count them by name.
 */
export function LeadStatusesView({ initial, kinds, max, canWrite }: { initial: LeadStatus[]; kinds: StatusKindInfo[]; max: number; canWrite: boolean }) {
  const seq = useRef(0);
  const toRows = (list: LeadStatus[]): Row[] => list.map((s) => ({ ...s, key: seq.current++ }));
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const [saved, setSaved] = useState(() => JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast, toasts } = useToasts();
  const reduce = useReducedMotion();

  const strip = (r: Row[]) => r.map(({ key, sortOrder, ...s }) => s);
  const dirty = JSON.stringify(strip(rows)) !== JSON.stringify(strip(toRows(JSON.parse(saved))));
  const kindOf = (k: string) => kinds.find((x) => x.key === k);

  const update = (key: number, patch: Partial<Row>) => setRows((r) => r.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const add = () => {
    if (rows.length >= max) return;
    setRows((r) => [...r, { key: seq.current++, id: null, label: '', kind: 'interested', color: PALETTE[r.length % PALETTE.length], active: true }]);
  };
  const remove = (key: number) => setRows((r) => r.filter((s) => s.key !== key));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ statuses: LeadStatus[] }>('/lead-statuses', {
        method: 'PUT',
        body: { statuses: rows.map((s) => ({ id: s.id, label: s.label.trim(), kind: s.kind, color: s.color, active: s.active })) },
      });
      setRows(toRows(r.statuses));
      setSaved(JSON.stringify(r.statuses));
      toast('تم حفظ حالات العملاء، وستظهر في تطبيق الـ Call Center عند فتحه', 'good');
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ls">
      <div className="section-head">
        <h3>حالات العملاء</h3>
        <span className="hint" style={{ margin: 0 }}>{rows.filter((r) => r.active).length} حالة مفعّلة</span>
      </div>
      <p className="hint">
        هذه هي الاختيارات التي تظهر للـ Call Center في نهاية كل مكالمة، وبها تُحسب نتائج الحملات. أضف ما تحتاجه من حالات بأسماء شركتك، ورتّبها بالسحب.
        نوع كل حالة يحدد ما يفعله النظام بالعميل بعدها. الاسم هنا هو الاسم الوحيد للحالة: يظهر على زرار الـ Call Center، وعلى شارة العميل في
        التطبيق والموقع، وفي التقارير.
      </p>

      <Reorder.Group axis="y" values={rows} onReorder={setRows} className="ls-list" as="div">
        <AnimatePresence initial={false}>
          {rows.map((s) => (
            <StatusRow key={s.key} s={s} kinds={kinds} kindHelp={kindOf(s.kind)?.help ?? ''} canWrite={canWrite} reduce={!!reduce} onChange={(p) => update(s.key, p)} onRemove={() => remove(s.key)} />
          ))}
        </AnimatePresence>
      </Reorder.Group>

      {canWrite && (
        <div className="ls-actions">
          <button type="button" className="cw-add" onClick={add} disabled={rows.length >= max}>+ إضافة حالة</button>
          <AnimatePresence>
            {dirty && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} className="ls-save">
                <button type="button" className="cw-btn-ghost" onClick={() => setRows(toRows(JSON.parse(saved)))} disabled={busy}>تراجع</button>
                <button type="button" className="primary cw-btn-main" onClick={save} disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ الحالات'}</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
      <AnimatePresence>{error && <motion.p className="cw-error" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{error}</motion.p>}</AnimatePresence>

      <div className="ls-legend card">
        <h4>أنواع الحالات</h4>
        <div>
          {kinds.map((k) => (
            <p key={k.key}><span className="ls-dot" style={{ background: KIND_COLOR[k.key] }} /><b>{k.label}:</b> {k.help}</p>
          ))}
        </div>
        <p className="cw-note">«تم الحجز» ليست حالة هنا: الحجز يُسجَّل دائمًا من فورم الحجز في التطبيق.</p>
      </div>
      {toasts}
    </section>
  );
}

function StatusRow({ s, kinds, kindHelp, canWrite, reduce, onChange, onRemove }: {
  s: Row; kinds: StatusKindInfo[]; kindHelp: string; canWrite: boolean; reduce: boolean; onChange: (p: Partial<Row>) => void; onRemove: () => void;
}) {
  const industry = useIndustry();
  const drag = useDragControls();
  const [palette, setPalette] = useState(false);
  return (
    <Reorder.Item
      value={s}
      as="div"
      dragListener={false}
      dragControls={drag}
      className={`ls-row${s.active ? '' : ' off'}`}
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 30, height: 0, marginBottom: 0, paddingBlock: 0 }}
      transition={{ duration: 0.25, ease: EASE }}
      whileDrag={{ scale: 1.02, boxShadow: '0 18px 40px -14px rgba(45,27,105,.35)' }}
    >
      {canWrite && (
        <button type="button" className="ls-grip" onPointerDown={(e) => drag.start(e)} aria-label="اسحب لتغيير الترتيب" title="اسحب لتغيير الترتيب">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
        </button>
      )}
      <div className="ls-color-wrap">
        <button type="button" className="ls-color" style={{ background: s.color ?? '#94a3b8' }} onClick={() => canWrite && setPalette((v) => !v)} aria-label="لون الحالة" disabled={!canWrite} />
        <AnimatePresence>
          {palette && (
            <motion.div className="ls-palette" initial={{ opacity: 0, scale: 0.9, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.16 }}>
              {PALETTE.map((c) => (
                <button key={c} type="button" style={{ background: c }} aria-label={c} onClick={() => { onChange({ color: c }); setPalette(false); }} className={s.color === c ? 'on' : ''} />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <input className="ls-label" value={s.label} maxLength={60} onChange={(e) => onChange({ label: e.target.value })} placeholder={`اسم الحالة (مثال: ${examplesFor(industry).statusLabel})`} disabled={!canWrite} aria-label="اسم الحالة" />
      <div className="ls-kind">
        <Select value={s.kind} onChange={(e) => onChange({ kind: e.target.value })} disabled={!canWrite} aria-label="نوع الحالة">
          {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </Select>
        <small>{kindHelp}</small>
      </div>
      <label className="ls-active" title={s.active ? 'مفعّلة' : 'متوقفة'}>
        <input type="checkbox" checked={s.active} onChange={(e) => onChange({ active: e.target.checked })} disabled={!canWrite} />
        <span>{s.active ? 'مفعّلة' : 'متوقفة'}</span>
      </label>
      {canWrite && (
        <button type="button" className="cw-icon-btn danger" onClick={onRemove} aria-label={`حذف ${s.label}`} title="حذف">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
        </button>
      )}
    </Reorder.Item>
  );
}

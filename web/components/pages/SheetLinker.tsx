'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { guessColumns } from '../../lib/campaigns';
import { ApiError, apiRequest } from '../../lib/http';
import { DEFAULT_SYNC, formatDateTime, syncLabel } from '../../lib/sheet-sync';
import { Select } from '../ui/Select';
import { SyncInterval } from '../ui/SyncInterval';
import { askConfirm } from '../ui/ConfirmHost';

const EASE = [0.23, 1, 0.32, 1] as const;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');

export interface LinkedSheet {
  id: number; label: string; sheetUrl: string; intervalMinutes: number; enabled: boolean; nextPollAt?: string | null; lastPolledAt: string | null;
  lastStatus: string | null; lastMessage: string | null; lastAdded: number; totalAdded: number; campaignId?: number | null;
}
export interface Cols { phone: string; name: string; whatsapp: string }
export const colsBody = (c: Cols) => ({ phone: c.phone, ...(c.name ? { name: c.name } : {}), ...(c.whatsapp ? { whatsapp: c.whatsapp } : {}) });

export const PullIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </svg>
);

const Reveal = ({ show, children }: { show: boolean; children: ReactNode }) => (
  <AnimatePresence initial={false}>
    {show && (
      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: EASE }} style={{ overflow: 'hidden' }}>
        {children}
      </motion.div>
    )}
  </AnimatePresence>
);

/** Which column holds the phone (required), the name and the WhatsApp number, each picked from the sheet's own headers. */
export function ColumnPicker({ headers, cols, onChange }: { headers: string[]; cols: Cols; onChange: (c: Cols) => void }) {
  const row = (key: keyof Cols, label: string, required = false) => (
    <div className="field">
      <label>
        {label}
        {required && <span className="cw-req"> *</span>}
      </label>
      <Select value={cols[key]} onChange={(e) => onChange({ ...cols, [key]: e.target.value })} aria-label={label}>
        <option value="">{required ? 'اختر العمود…' : 'غير موجود'}</option>
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </Select>
    </div>
  );
  return (
    <div className="cw-grid-3">
      {row('phone', 'عمود رقم الهاتف', true)}
      {row('name', 'عمود الاسم')}
      {row('whatsapp', 'عمود الواتساب')}
    </div>
  );
}

/**
 * Links a Google Sheet: paste the link, read its columns, pick them, choose how often it is pulled, then link it and pull
 * the leads at once. `endpoint` is where the sheet is created (a doctor's or a campaign's sheets).
 */
export function SheetLinkForm({ endpoint, defaultLabel, campaigns, onAdded }: {
  endpoint: string;
  defaultLabel: string;
  /** A doctor's campaigns: the sheet can feed one of them; none = the doctor's automatic-sheet campaign. */
  campaigns?: { id: number; name: string }[];
  onAdded: () => void;
}) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [headers, setHeaders] = useState<string[] | null>(null);
  const [total, setTotal] = useState(0);
  const [cols, setCols] = useState<Cols>({ phone: '', name: '', whatsapp: '' });
  const [interval, setIntervalMin] = useState(DEFAULT_SYNC);
  const [busy, setBusy] = useState<'read' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function read() {
    if (!/^https?:\/\//i.test(url.trim())) return setError('يُرجى لصق رابط Google Sheet كاملًا');
    setBusy('read');
    setError(null);
    setDone(null);
    try {
      const r = await apiRequest<{ headers: string[]; totalRows: number; guess: Partial<Cols> }>('/sheet-headers', { method: 'POST', body: { sheetUrl: url.trim() } });
      setHeaders(r.headers);
      setTotal(r.totalRows);
      const g = { ...guessColumns(r.headers), ...r.guess };
      setCols({ phone: g.phone ?? '', name: g.name ?? '', whatsapp: g.whatsapp ?? '' });
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!cols.phone) return setError('يُرجى اختيار عمود رقم الهاتف');
    setBusy('save');
    setError(null);
    try {
      const name = (label.trim() || campaigns?.find((c) => String(c.id) === campaignId)?.name || defaultLabel).slice(0, 255);
      const r = await apiRequest<{ firstPoll?: { status: string; added: number; message: string | null } }>(endpoint, {
        method: 'POST',
        body: { label: name, sheetUrl: url.trim(), columns: colsBody(cols), intervalMinutes: interval, ...(campaignId ? { campaignId: Number(campaignId) } : {}) },
      });
      const p = r.firstPoll;
      setDone(!p || p.status === 'ok' ? `تم ربط الشيت${p ? ` وسحب ${p.added} ليد جديد` : ''}. سيُسحب تلقائيًا ${syncLabel(interval)}.` : `تم ربط الشيت، لكن السحب الأول لم ينجح: ${p.message ?? ''}`);
      setUrl('');
      setLabel('');
      setHeaders(null);
      onAdded();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="cw-box">
      <div className="cw-url">
        <input type="url" dir="ltr" value={url} onChange={(e) => { setUrl(e.target.value); setHeaders(null); }} placeholder="https://docs.google.com/spreadsheets/d/…" aria-label="رابط Google Sheet" />
        <button type="button" onClick={read} disabled={!url.trim() || busy !== null}>
          {busy === 'read' ? 'جارٍ القراءة…' : 'قراءة الأعمدة'}
        </button>
      </div>
      <p className="cw-note">يجب أن يكون الشيت متاحًا لأي شخص لديه الرابط (عرض فقط)، والصف الأول عناوين الأعمدة.</p>
      <Reveal show={!!headers}>
        {headers && (
          <div className="cw-map">
            <p className="cw-note">وُجد {total} صفًا. حدّد الأعمدة:</p>
            <ColumnPicker headers={headers} cols={cols} onChange={setCols} />
            <div className="cw-grid-2">
              <div className="field">
                <label>اسم الشيت</label>
                <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={defaultLabel} maxLength={255} />
              </div>
              {campaigns && (
                <div className="field">
                  <label>الحملة</label>
                  <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} aria-label="الحملة">
                    <option value="">حملة الشيتات التلقائية</option>
                    {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </div>
              )}
            </div>
            <div className="cw-interval">
              <span>سحب الليدز تلقائيًا</span>
              <SyncInterval value={interval} onChange={setIntervalMin} label="مدة سحب الليدز" />
            </div>
            <motion.button type="button" className="primary cw-pull" onClick={save} disabled={busy !== null} whileTap={{ scale: 0.97 }}>
              {busy === 'save' ? <span className="cw-spin" aria-hidden="true" /> : <PullIcon />}
              {busy === 'save' ? 'جارٍ الربط والسحب…' : 'ربط الشيت وسحب الليدز الآن'}
            </motion.button>
          </div>
        )}
      </Reveal>
      <AnimatePresence>{error && <motion.p className="cw-error" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>{error}</motion.p>}</AnimatePresence>
      <AnimatePresence>{done && <motion.p className="cw-ok" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{done}</motion.p>}</AnimatePresence>
    </div>
  );
}

/** One linked sheet: pull now, how often, pause or unlink, and what it brought in. */
export function SheetCard({ sheet, onChange }: { sheet: LinkedSheet; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [interval, setIntervalMin] = useState(sheet.intervalMinutes);

  async function act(kind: string, fn: () => Promise<{ text: string; bad?: boolean } | void>) {
    setBusy(kind);
    setNote(null);
    try {
      const r = await fn();
      if (r) setNote(r);
      onChange();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    } finally {
      setBusy(null);
    }
  }
  const pull = () =>
    act('pull', async () => {
      const r = await apiRequest<{ status: string; added: number; message: string | null }>(`/sheets/${sheet.id}/poll`, { method: 'POST', body: {} });
      return r.status === 'ok' ? { text: r.message ?? (r.added ? `تم سحب ${r.added} ليد جديد` : 'لا توجد ليدز جديدة في الشيت') } : { text: r.message ?? 'تعذّر السحب', bad: true };
    });
  const changeInterval = (m: number) => {
    setIntervalMin(m);
    if (m < 10 || m > 1440) return;
    void act('interval', async () => {
      await apiRequest(`/sheets/${sheet.id}`, { method: 'PATCH', body: { intervalMinutes: m } });
      return { text: `سيُسحب ${syncLabel(m)}` };
    });
  };
  const toggle = () => act('toggle', async () => { await apiRequest(`/sheets/${sheet.id}`, { method: 'PATCH', body: { enabled: !sheet.enabled } }); });
  const unlink = async () => {
    if (!(await askConfirm(`فصل الشيت «${sheet.label}»؟`, { sub: 'الليدز التي دخلت منه تبقى كما هي.', confirmLabel: 'فصل الشيت' }))) return;
    void act('unlink', async () => { await apiRequest(`/sheets/${sheet.id}`, { method: 'DELETE' }); });
  };

  const bad = sheet.lastStatus === 'error';
  return (
    <motion.div className={`cw-sheet${sheet.enabled ? '' : ' paused'}`} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
      <div className="cw-sheet-main">
        <span className={`cw-dot ${!sheet.enabled ? 'off' : bad ? 'bad' : 'good'}`} aria-hidden="true" />
        <div>
          <b>{sheet.label}</b>
          <small>
            {sheet.enabled ? `يُسحب ${syncLabel(sheet.intervalMinutes)}` : 'السحب متوقف'} · إجمالي ما سُحب: {sheet.totalAdded}
            {sheet.lastPolledAt ? ` · آخر سحب: ${formatDateTime(sheet.lastPolledAt)}` : ''}
          </small>
          {bad && sheet.lastMessage && <small className="cw-sheet-err">آخر خطأ: {sheet.lastMessage}</small>}
          {!bad && sheet.lastMessage && <small>آخر قراءة: {sheet.lastMessage}</small>}
        </div>
        <a className="cw-sheet-open" href={sheet.sheetUrl} target="_blank" rel="noreferrer" title="فتح الشيت">فتح الشيت ↗</a>
      </div>
      <div className="cw-sheet-actions">
        <SyncInterval value={interval} onChange={changeInterval} label="مدة سحب الليدز" disabled={busy !== null} />
        <motion.button type="button" className="primary" onClick={pull} disabled={busy !== null} whileTap={{ scale: 0.96 }}>
          {busy === 'pull' ? <span className="cw-spin" aria-hidden="true" /> : <PullIcon />}
          {busy === 'pull' ? 'جارٍ السحب…' : 'سحب الليدز الآن'}
        </motion.button>
        <button type="button" className="cw-btn-ghost" onClick={toggle} disabled={busy !== null}>{sheet.enabled ? 'إيقاف السحب' : 'تشغيل السحب'}</button>
        <button type="button" className="cw-btn-ghost danger" onClick={unlink} disabled={busy !== null}>فصل</button>
      </div>
      <AnimatePresence>{note && <motion.p className={note.bad ? 'cw-error' : 'cw-ok'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{note.text}</motion.p>}</AnimatePresence>
    </motion.div>
  );
}

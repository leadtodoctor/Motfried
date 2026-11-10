'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '../../lib/billing';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import type { Campaign, Doctor } from '../../lib/types';

interface Raw { rawToken: string; headers: string[]; totalRows: number; sampleRows: Record<string, unknown>[] | unknown[][]; sheetWarning: string | null }
interface Preview { batchToken: string; totalRows: number; validCount: number; duplicateCount: number; invalidCount: number; linkedRepCount: number; warning: string | null }
interface UploadRow { id: number; filename: string | null; totalRows: number; validCount: number; duplicateCount: number; invalidCount: number; createdAt: string; uploadedByName: string | null; remainingLeadCount: number; contactedCount: number }

const FIELDS: [string, string, boolean][] = [
  ['phone', 'الجوال', true], ['name', 'الاسم', false], ['phoneBackup', 'جوال آخر', false],
  ['nameBackup', 'اسم آخر', false], ['whatsapp', 'واتساب', false],
];

/** رفع الشيتات: a file or Google Sheet link in three steps (upload, map the columns, confirm) on /api/campaigns/:id/upload. */
export function UploadView({ doctors, canWrite }: { doctors: Doctor[]; canWrite: boolean }) {
  const [doctorId, setDoctorId] = useState('');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignId, setCampaignId] = useState('');
  const [history, setHistory] = useState<UploadRow[]>([]);
  const [sheetUrl, setSheetUrl] = useState('');
  const [raw, setRaw] = useState<Raw | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const fail = (e: unknown) => setMsg({ text: e instanceof Error ? e.message : 'حدث خطأ', bad: true });

  useEffect(() => {
    setCampaigns([]); setCampaignId('');
    if (doctorId) apiRequest<Doctor>(`/doctors/${doctorId}`).then((d) => setCampaigns(d.campaigns ?? [])).catch(fail);
  }, [doctorId]);

  const loadHistory = useCallback(async () => {
    if (!campaignId) { setHistory([]); return; }
    try { setHistory(await apiRequest<UploadRow[]>(`/campaigns/${campaignId}/uploads`)); } catch (e) { fail(e); }
  }, [campaignId]);
  useEffect(() => { loadHistory(); setRaw(null); setPreview(null); }, [loadHistory]);

  async function start(file: File | null) {
    setBusy(true); setMsg(null);
    try {
      const body = new FormData();
      if (file) body.append('file', file); else body.append('sheetUrl', sheetUrl);
      const res = await fetch(`/api/campaigns/${campaignId}/upload`, { method: 'POST', body, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, json));
      const r = json as Raw;
      setRaw(r); setPreview(null);
      const guess = (re: RegExp) => r.headers.find((h) => re.test(h)) ?? '';
      setMap({ phone: guess(/phone|mobile|موبايل|تليفون|هاتف|رقم/i), name: guess(/name|اسم/i) });
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function applyMap() {
    if (!raw) return;
    if (!map.phone) { setMsg({ text: 'اختر عمود الجوال', bad: true }); return; }
    setBusy(true); setMsg(null);
    try {
      const body = Object.fromEntries(Object.entries(map).filter(([, v]) => v));
      setPreview(await apiRequest<Preview>(`/campaigns/${campaignId}/upload/${raw.rawToken}/columns`, { method: 'POST', body }));
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true); setMsg(null);
    try {
      const r = await apiRequest<{ validCount: number }>(`/campaigns/${campaignId}/upload/${preview.batchToken}/confirm`, { method: 'POST', body: {} });
      setMsg({ text: `أُضيف ${r.validCount} عميل` });
      setRaw(null); setPreview(null); await loadHistory();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function undo(id: number) {
    if (!window.confirm('تحذف هذه الرفعة؟ العملاء الذين لم يتم التعامل معهم سيُحذفون.')) return;
    try { await apiRequest(`/campaigns/${campaignId}/uploads/${id}`, { method: 'DELETE' }); await loadHistory(); } catch (e) { fail(e); }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="card" style={{ padding: 16, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="الدكتور">
          <option value="">اختر الدكتور…</option>
          {doctors.filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} disabled={!campaigns.length} aria-label="الحملة">
          <option value="">{doctorId && !campaigns.length ? 'لا يوجد حملات' : 'اختر الحملة…'}</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </section>

      {msg && <p className="hint" role="status" style={{ color: msg.bad ? 'var(--critical)' : 'var(--good)' }}>{msg.text}</p>}

      {campaignId && canWrite && !raw && (
        <section className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
          <h3 style={{ margin: 0 }}>1. ارفع الشيت</h3>
          <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={(e) => e.target.files?.[0] && start(e.target.files[0])} />
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={{ flex: 1 }} dir="ltr" placeholder="أو رابط Google Sheet" value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} />
            <button type="button" className="primary" disabled={busy || !sheetUrl.trim()} onClick={() => start(null)}>استيراد</button>
          </div>
        </section>
      )}

      {raw && (
        <section className="card" style={{ padding: 16, display: 'grid', gap: 12 }}>
          <h3 style={{ margin: 0 }}>2. اربط الأعمدة ({raw.totalRows} صف)</h3>
          {raw.sheetWarning && <p className="hint" style={{ color: 'var(--warning)' }}>{raw.sheetWarning}</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            {FIELDS.map(([k, label, req]) => (
              <label key={k} className="hint">{label}{req ? ' *' : ''}
                <select value={map[k] ?? ''} onChange={(e) => setMap({ ...map, [k]: e.target.value })}>
                  <option value="">—</option>
                  {raw.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="primary" disabled={busy} onClick={applyMap}>معاينة</button>
            <button type="button" onClick={() => { apiRequest(`/campaigns/${campaignId}/upload/${raw.rawToken}`, { method: 'DELETE' }).catch(() => {}); setRaw(null); setPreview(null); }}>إلغاء</button>
          </div>
        </section>
      )}

      {preview && (
        <section className="card" style={{ padding: 16, display: 'grid', gap: 12 }}>
          <h3 style={{ margin: 0 }}>3. راجع وأكّد</h3>
          <div className="tiles">
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">سيُضاف</div><div className="value">{preview.validCount}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">مكرر</div><div className="value">{preview.duplicateCount}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">رقم غير صحيح</div><div className="value">{preview.invalidCount}</div></div>
          </div>
          {preview.warning && <p className="hint" style={{ color: 'var(--warning)' }}>{preview.warning}</p>}
          <div><button type="button" className="primary" disabled={busy || preview.validCount === 0} onClick={confirm}>تأكيد الرفع</button></div>
        </section>
      )}

      {campaignId && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الملف</th><th>التاريخ</th><th>الصفوف</th><th>أُضيف</th><th>مكرر</th><th>غير صحيح</th><th>لم تُوزَّع بعد</th><th /></tr></thead>
            <tbody>
              {history.length === 0 && <tr><td colSpan={8} className="hint">لا يوجد رفعات بعد.</td></tr>}
              {history.map((u) => (
                <tr key={u.id}>
                  <td dir="ltr" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.filename ?? '—'}</td>
                  <td className="nowrap">{formatDate(u.createdAt)}</td>
                  <td>{u.totalRows}</td><td>{u.validCount}</td><td>{u.duplicateCount}</td><td>{u.invalidCount}</td><td>{u.remainingLeadCount}</td>
                  <td>{canWrite && <button type="button" onClick={() => undo(u.id)}>تراجع</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

'use client';

import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDate } from '../../lib/billing';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { DEFAULT_SYNC, syncLabel, validSync } from '../../lib/sheet-sync';
import type { Campaign, Doctor, Service } from '../../lib/types';
import { FileDrop } from '../ui/FileDrop';
import { SyncInterval } from '../ui/SyncInterval';
import { Select } from '../ui/Select';

interface Raw { rawToken: string; headers: string[]; totalRows: number; sampleRows: Record<string, unknown>[] | unknown[][]; sheetWarning: string | null }
interface Preview { batchToken: string; columnsUsed: Record<string, string>; totalRows: number; validCount: number; duplicateCount: number; invalidCount: number; linkedRepCount: number; noLinkedReps: boolean; warning: string | null }
interface UploadRow { id: number; filename: string | null; totalRows: number; validCount: number; duplicateCount: number; invalidCount: number; createdAt: string; uploadedByName: string | null; remainingLeadCount: number; contactedCount: number }

const FIELDS: { key: string; label: string; required: boolean; icon: string }[] = [
  { key: 'phone', label: 'الجوال', required: true, icon: 'call' },
  { key: 'name', label: 'الاسم', required: false, icon: 'person' },
  { key: 'phoneBackup', label: 'جوال آخر', required: false, icon: 'phone_forwarded' },
  { key: 'nameBackup', label: 'اسم آخر', required: false, icon: 'badge' },
  { key: 'whatsapp', label: 'واتساب', required: false, icon: 'chat' },
];
const STEPS = ['الحملة', 'رفع الشيت', 'ربط الأعمدة', 'التأكيد'];

/** The first few values of one column, whatever shape the API sent the sample rows in. */
function samples(raw: Raw, header: string): string[] {
  const i = raw.headers.indexOf(header);
  return (raw.sampleRows as unknown[])
    .map((r) => (Array.isArray(r) ? r[i] : (r as Record<string, unknown>)?.[header]))
    .map((v) => (v === null || v === undefined ? '' : String(v).trim()))
    .filter(Boolean)
    .slice(0, 3);
}

/** رفع الشيتات: a file or Google Sheet link in three steps (upload, map the columns, confirm) on /api/campaigns/:id/upload. */
export function UploadView({ doctors, canWrite }: { doctors: Doctor[]; canWrite: boolean }) {
  const t = useTerms();
  const [doctorId, setDoctorId] = useState('');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignId, setCampaignId] = useState('');
  const [history, setHistory] = useState<UploadRow[]>([]);
  const [sheetUrl, setSheetUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  /** The Google Sheet link the rows came from (null for a file): only a link can be kept in sync. */
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sync, setSync] = useState(true);
  const [syncMinutes, setSyncMinutes] = useState(DEFAULT_SYNC);
  const [raw, setRaw] = useState<Raw | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  /** The service the uploaded leads are for: without one they show as «بدون خدمة» in the doctor's report. */
  const [services, setServices] = useState<Service[]>([]);
  const [serviceId, setServiceId] = useState('');
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const fail = (e: unknown) => setMsg({ text: e instanceof Error ? e.message : 'حدث خطأ', bad: true });
  const step = preview ? 3 : raw ? 2 : campaignId ? 1 : 0;

  useEffect(() => {
    apiRequest<Service[]>('/services')
      .then((all) => {
        const live = all.filter((x) => x.active);
        setServices(live);
        if (live.length === 1) setServiceId(String(live[0].id)); // one service: it is the one
      })
      .catch(() => setServices([]));
  }, []);

  /** Campaigns of several doctors: picked here on their own, without a doctor. */
  const [multi, setMulti] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    apiRequest<{ id: number; name: string; doctorId: number | null }[]>('/campaigns')
      .then((all) => setMulti(all.filter((c) => c.doctorId === null)))
      .catch(() => setMulti([]));
  }, []);
  /** The source is a doctor (its campaigns follow), a several-doctor campaign ("camp:<id>"), or the general leads ("general"). */
  const byDoctor = /^\d+$/.test(doctorId);

  useEffect(() => {
    setCampaigns([]); setCampaignId('');
    if (!doctorId) return;
    if (doctorId === 'general') {
      apiRequest<{ id: number; name: string }>('/campaigns/general', { method: 'POST', body: {} })
        .then((c) => { setCampaigns([c as unknown as Campaign]); setCampaignId(String(c.id)); })
        .catch(fail);
    } else if (doctorId.startsWith('camp:')) {
      const c = multi.find((x) => `camp:${x.id}` === doctorId);
      if (c) { setCampaigns([c as unknown as Campaign]); setCampaignId(String(c.id)); }
    } else {
      apiRequest<Doctor>(`/doctors/${doctorId}`).then((d) => setCampaigns(d.campaigns ?? [])).catch(fail);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId]);

  const loadHistory = useCallback(async () => {
    if (!campaignId) { setHistory([]); return; }
    try { setHistory(await apiRequest<UploadRow[]>(`/campaigns/${campaignId}/uploads`)); } catch (e) { fail(e); }
  }, [campaignId]);
  useEffect(() => { loadHistory(); setRaw(null); setPreview(null); setFile(null); }, [loadHistory]);

  async function start(picked: File | null) {
    setBusy(true); setMsg(null);
    try {
      const body = new FormData();
      if (picked) body.append('file', picked); else body.append('sheetUrl', sheetUrl.trim());
      const res = await fetch(`/api/campaigns/${campaignId}/upload`, { method: 'POST', body, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, json));
      const r = json as Raw;
      setRaw(r); setPreview(null);
      setSourceUrl(picked ? null : sheetUrl.trim());
      const guess = (re: RegExp) => r.headers.find((h) => re.test(h)) ?? '';
      setMap({ phone: guess(/phone|mobile|موبايل|تليفون|هاتف|جوال|رقم/i), name: guess(/^name$|full.?name|الاسم|اسم/i) });
    } catch (e) { fail(e); setFile(null); } finally { setBusy(false); }
  }

  function choose(f: File | null) {
    setMsg(null);
    if (f && !/\.(xlsx|xls|csv)$/i.test(f.name)) { setMsg({ text: 'الملف لازم يكون Excel أو CSV', bad: true }); return; }
    setFile(f);
    if (f) start(f);
  }

  async function applyMap() {
    if (!raw) return;
    if (!map.phone) { setMsg({ text: 'اختر عمود الجوال', bad: true }); return; }
    setBusy(true); setMsg(null);
    try {
      const body: Record<string, unknown> = Object.fromEntries(Object.entries(map).filter(([, v]) => v));
      if (serviceId) body.serviceId = Number(serviceId);
      setPreview(await apiRequest<Preview>(`/campaigns/${campaignId}/upload/${raw.rawToken}/columns`, { method: 'POST', body }));
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  function cancel() {
    if (raw) apiRequest(`/campaigns/${campaignId}/upload/${raw.rawToken}`, { method: 'DELETE' }).catch(() => {});
    setRaw(null); setPreview(null); setFile(null); setSourceUrl(null); setMsg(null);
  }

  /** Keeps the sheet in sync: a sheet already linked for this doctor only gets its schedule updated, so a second import never links it twice. */
  async function enableSync(url: string, columns: Record<string, string>, minutes: number): Promise<string | null> {
    try {
      const linked = await apiRequest<{ id: number; sheetUrl: string }[]>(byDoctor ? `/doctors/${doctorId}/sheets` : `/campaigns/${campaignId}/sheets`);
      const same = linked.find((x) => x.sheetUrl.trim() === url);
      if (same) {
        await apiRequest(`/sheets/${same.id}`, { method: 'PATCH', body: { enabled: true, intervalMinutes: minutes } });
        return null;
      }
      const label = campaigns.find((c) => String(c.id) === campaignId)?.name ?? 'شيت';
      const body = { sheetUrl: url, label, columns, intervalMinutes: minutes, ...(serviceId ? { serviceId: Number(serviceId) } : {}) };
      if (byDoctor) await apiRequest(`/doctors/${doctorId}/sheets`, { method: 'POST', body: { ...body, campaignId: Number(campaignId) } });
      else await apiRequest(`/campaigns/${campaignId}/sheets`, { method: 'POST', body });
      return null;
    } catch (e) { return e instanceof Error ? e.message : 'حدث خطأ'; }
  }

  async function confirm() {
    if (!preview) return;
    const url = sourceUrl;
    const keepInSync = !!url && sync;
    if (keepInSync && !validSync(syncMinutes)) { setMsg({ text: 'مدة المزامنة لازم تكون بين 10 دقايق و24 ساعة', bad: true }); return; }
    setBusy(true); setMsg(null);
    try {
      // `force`: with no rep linked to the doctor yet the leads simply wait in the pool until one is linked from the distribution page
      const added = preview.validCount > 0
        ? (await apiRequest<{ validCount: number }>(`/campaigns/${campaignId}/upload/${preview.batchToken}/confirm`, { method: 'POST', body: { force: true } })).validCount
        : 0;
      const syncError = keepInSync ? await enableSync(url, preview.columnsUsed, syncMinutes) : null;
      const parts = [added > 0 ? `اتضاف ${added} عميل` : 'مفيش عملاء جداد في الشيت'];
      if (keepInSync && !syncError) parts.push(`والشيت هيتزامن تلقائي ${syncLabel(syncMinutes)}`);
      if (syncError) parts.push(`لكن المزامنة التلقائية ما اتفعّلتش: ${syncError}`);
      setMsg({ text: parts.join(' '), bad: !!syncError });
      setRaw(null); setPreview(null); setFile(null); setSourceUrl(null); await loadHistory();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function undo(id: number) {
    if (!window.confirm('تحذف هذه الرفعة؟ العملاء الذين لم يتم التعامل معهم سيُحذفون.')) return;
    try { await apiRequest(`/campaigns/${campaignId}/uploads/${id}`, { method: 'DELETE' }); await loadHistory(); } catch (e) { fail(e); }
  }

  const used = useMemo(() => new Set(Object.values(map).filter(Boolean)), [map]);

  return (
    <div className="up">
      <ol className="up-steps" aria-label="خطوات الرفع">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? 'done' : i === step ? 'now' : undefined} aria-current={i === step ? 'step' : undefined}>
            <span className="up-dot">{i < step ? <span className="material-symbols-outlined" aria-hidden="true">check</span> : i + 1}</span>
            <span>{s}</span>
          </li>
        ))}
      </ol>

      <section className="card up-card">
        <h3>اختر مصدر الليدز</h3>
        <p className="hint" style={{ margin: '0 0 10px' }}>
          ارفع الشيت على {t.unit} وحملة من حملاته، أو على حملة تشمل أكثر من {t.unit}، أو كليدز عامة بدون {t.unit} يُحدَّد {withAl(t.unit)} فيها عند الحجز.
        </p>
        <div className="up-pick">
          <label className="up-field">
            <span>{withAl(t.unit)} أو الحملة</span>
            <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
              <option value="">اختر…</option>
              <option value="general">ليدز عامة (بدون {t.unit})</option>
              {multi.map((c) => <option key={`c${c.id}`} value={`camp:${c.id}`}>حملة: {c.name}</option>)}
              {doctors.filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </label>
          <label className="up-field">
            <span>الحملة</span>
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} disabled={!campaigns.length || !byDoctor}>
              <option value="">{doctorId && !campaigns.length ? 'لا يوجد حملات' : 'اختر الحملة…'}</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </label>
          <label className="up-field">
            <span>الخدمة</span>
            <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)} disabled={!!raw}>
              <option value="">بدون خدمة</option>
              {services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </label>
        </div>
      </section>

      {msg && <p className={`up-msg${msg.bad ? ' bad' : ''}`} role="status">{msg.text}</p>}

      {campaignId && canWrite && !raw && (
        <section className="card up-card">
          <h3>ارفع الشيت</h3>
          <FileDrop file={file} onFile={choose} accept=".xlsx,.xls,.csv" title="اسحب ملف الشيت هنا" hint="Excel (xlsx / xls) أو CSV" icon="upload_file" fileIcon="table_view" disabled={busy} />
          {busy && file && <p className="hint">جارٍ قراءة الملف…</p>}
          <div className="up-or"><span>أو</span></div>
          <form className="up-link" onSubmit={(e) => { e.preventDefault(); if (sheetUrl.trim()) start(null); }}>
            <span className="material-symbols-outlined" aria-hidden="true">link</span>
            <input dir="ltr" type="url" placeholder="https://docs.google.com/spreadsheets/…" aria-label="رابط Google Sheet" value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} disabled={busy} />
            <button type="submit" className="primary" disabled={busy || !sheetUrl.trim()}>{busy && !file ? 'جارٍ الاستيراد…' : 'استيراد'}</button>
          </form>
        </section>
      )}

      {raw && (
        <section className="card up-card">
          <div className="up-head">
            <h3>اربط الأعمدة</h3>
            <span className="up-chip">{raw.totalRows} صف · {raw.headers.length} عمود</span>
          </div>
          <p className="hint" style={{ margin: 0 }}>اختار لكل خانة العمود اللي فيه البيانات بتاعتها في الشيت. الجوال بس هو المطلوب.</p>
          {raw.sheetWarning && <p className="up-msg warn">{raw.sheetWarning}</p>}
          <div className="up-map" role="table" aria-label="ربط الأعمدة">
            <div className="up-map-row up-map-th" role="row">
              <span role="columnheader">الخانة</span><span role="columnheader">العمود في الشيت</span><span role="columnheader">أمثلة من الشيت</span>
            </div>
            {FIELDS.map((f) => {
              const v = map[f.key] ?? '';
              const ex = v ? samples(raw, v) : [];
              return (
                <div key={f.key} className={`up-map-row${v ? ' set' : ''}`} role="row">
                  <span className="up-map-name" role="cell">
                    <span className="material-symbols-outlined" aria-hidden="true">{f.icon}</span>
                    {f.label}{f.required && <b className="up-req" aria-label="مطلوب">*</b>}
                  </span>
                  <span role="cell">
                    <Select aria-label={`عمود ${f.label}`} value={v} onChange={(e) => setMap({ ...map, [f.key]: e.target.value })} className={f.required && !v ? 'missing' : undefined}>
                      <option value="">{f.required ? 'اختر العمود…' : 'مش موجود'}</option>
                      {raw.headers.map((h) => <option key={h} value={h} disabled={used.has(h) && h !== v}>{h}</option>)}
                    </Select>
                  </span>
                  <span className="up-ex" role="cell">
                    {ex.length ? ex.map((x, i) => <bdi key={i} className="up-ex-val" title={x}>{x}</bdi>) : <span className="hint">—</span>}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="up-actions">
            <button type="button" className="primary" disabled={busy || !map.phone} onClick={applyMap}>{busy ? 'جارٍ المعاينة…' : 'معاينة'}</button>
            <button type="button" onClick={cancel} disabled={busy}>إلغاء</button>
          </div>
        </section>
      )}

      {preview && (
        <section className="card up-card">
          <h3>راجع وأكّد</h3>
          <div className="tiles">
            <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">هيتضاف</div><div className="value">{preview.validCount}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">مكرر</div><div className="value">{preview.duplicateCount}</div></div>
            <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">رقم غير صحيح</div><div className="value">{preview.invalidCount}</div></div>
          </div>
          {preview.noLinkedReps && (
            <p className="up-msg info">
              مفيش موظف مربوط بـ{withAl(t.unit)} ده لسه، فـ{t.clients} هيتحفظوا في {t.pool} لحد ما تربط موظف من <Link href="/distribution">صفحة التوزيع</Link> ويسحب منهم. تقدر تكمّل عادي.
            </p>
          )}
          {sourceUrl && (
            <div className="up-sync">
              <label className="up-sync-check">
                <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} disabled={busy} />
                <span>
                  <b>زامن الشيت ده تلقائي</b>
                  <span className="hint">النظام هيفحص الشيت بنفسه ويضيف العملاء الجداد بس، من غير تكرار ومن غير ما تحتاج تعيد الرفع.</span>
                </span>
              </label>
              {sync && (
                <label className="up-field">
                  <span>يفحص الشيت</span>
                  <SyncInterval value={syncMinutes} onChange={setSyncMinutes} disabled={busy} />
                </label>
              )}
            </div>
          )}
          <div className="up-actions">
            <button type="button" className="primary" disabled={busy || (preview.validCount === 0 && !(sourceUrl && sync))} onClick={confirm}>
              {busy ? 'جارٍ الإضافة…' : preview.validCount === 0 ? 'فعّل المزامنة' : preview.noLinkedReps ? `احفظ ${preview.validCount} عميل في المخزن` : `أضف ${preview.validCount} عميل`}
            </button>
            <button type="button" onClick={() => setPreview(null)} disabled={busy}>رجوع للأعمدة</button>
            <button type="button" onClick={cancel} disabled={busy}>إلغاء</button>
          </div>
        </section>
      )}

      {campaignId && (
        <section className="card up-card">
          <h3>الرفعات السابقة</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>الملف</th><th>التاريخ</th><th>الصفوف</th><th>اتضاف</th><th>مكرر</th><th>غير صحيح</th><th>لم تُوزَّع بعد</th><th /></tr></thead>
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
        </section>
      )}
    </div>
  );
}

'use client';

import { useRef, useState } from 'react';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { FileDrop } from '../ui/FileDrop';
import { askConfirm } from '../ui/ConfirmHost';

interface Current { versionCode: number; versionName: string; notes: string | null; mandatory: boolean }

/** إصدار التطبيق: publish the Android build every company's phones update from (POST /api/app-release). */
export function AppReleaseView({ initial }: { initial: Current | null }) {
  const [current, setCurrent] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | undefined>(undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  /** Turns the forced update on or off for the build already published, with no upload. */
  async function toggleMandatory() {
    if (!current) return;
    const next = !current.mandatory;
    if (next && !(await askConfirm('فرض التحديث على كل الهواتف؟', { sub: 'ستتوقف كل الهواتف التي تعمل بنسخة أقدم عند نافذة التحديث حتى تُثبَّت هذه النسخة.', confirmLabel: 'فرض التحديث' }))) return;
    setBusy(true); setMsg(null);
    try {
      await apiRequest('/app-release/mandatory', { method: 'POST', body: { mandatory: next } });
      setCurrent({ ...current, mandatory: next });
      setMsg({ text: next ? 'التحديث بقى إجباريًا' : 'التحديث بقى اختياريًا' });
    } catch (err) { setMsg({ text: err instanceof Error ? err.message : 'حدث خطأ', bad: true }); } finally { setBusy(false); }
  }

  /** Uploads with XMLHttpRequest (fetch cannot report upload progress), so the bar moves while a large APK goes up. */
  function send(body: FormData): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/app-release');
      xhr.upload.onprogress = (ev) => ev.lengthComputable && setProgress((ev.loaded / ev.total) * 100);
      xhr.onerror = () => reject(new Error('تعذّر الاتصال بالخادم'));
      xhr.onload = () => {
        let json: unknown = null;
        try { json = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new ApiError(xhr.status, errorMessage(xhr.status, json)));
      };
      xhr.send(body);
    });
  }

  function choose(f: File | null) {
    setMsg(null);
    if (f && !/\.apk$/i.test(f.name)) { setFile(null); setMsg({ text: 'الملف لازم يكون بصيغة APK', bad: true }); return; }
    setFile(f);
  }

  async function publish(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file?.size) { setMsg({ text: 'اختر ملف الـAPK', bad: true }); return; }
    const body = new FormData(e.currentTarget);
    body.set('file', file);
    setBusy(true); setMsg(null); setProgress(0);
    try {
      await send(body);
      const r = await fetch('/api/app-release', { cache: 'no-store' }).then((x) => x.json());
      setCurrent(r.current);
      setFile(null);
      formRef.current?.reset();
      setMsg({ text: 'نُشر الإصدار' });
    } catch (err) { setMsg({ text: err instanceof Error ? err.message : 'حدث خطأ', bad: true }); } finally { setBusy(false); setProgress(undefined); }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 640 }}>
      <section className="card" style={{ padding: 16 }}>
        <h3>الإصدار المنشور</h3>
        {current ? (
          <>
            <p style={{ margin: 0 }}>{current.versionName} <span className="hint" dir="ltr">(code {current.versionCode})</span>{current.notes && <><br /><span className="hint">{current.notes}</span></>}</p>
            <p className="hint" style={{ margin: '8px 0 0' }}>
              {current.mandatory ? 'إجباري: الموبايلات على نسخة أقدم بتتوقف عند نافذة التحديث.' : 'اختياري: الموبايلات بتعرض التحديث كل 6 ساعات تقريبًا من غير ما توقف الشغل.'}
            </p>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
              <button type="button" onClick={toggleMandatory} disabled={busy}>{current.mandatory ? 'اجعله اختياريًا' : 'اجعله إجباريًا'}</button>
            </div>
          </>
        ) : <p className="hint">لا يوجد إصدار منشور.</p>}
      </section>
      <form ref={formRef} className="card" style={{ padding: 16, display: 'grid', gap: 12 }} onSubmit={publish}>
        <h3 style={{ margin: 0 }}>نشر إصدار جديد</h3>
        <FileDrop file={file} onFile={choose} accept=".apk,application/vnd.android.package-archive" title="اسحب ملف الـAPK هنا" hint="ملف بصيغة APK فقط" icon="upload_file" fileIcon="android" disabled={busy} progress={progress} />
        <textarea name="notes" rows={3} placeholder="ملاحظات الإصدار (اختياري)" maxLength={500} />
        <label className="hint"><input type="checkbox" name="mandatory" value="true" /> إجباري: توقف التلفونات اللي على نسخة أقدم لحد ما تنزّله</label>
        <label className="hint"><input type="checkbox" name="force" value="true" /> انشر حتى إذا الرقم غير أكبر من المنشور</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="submit" className="primary" disabled={busy || !file}>{busy ? `جارٍ الرفع… ${Math.round(progress ?? 0)}%` : 'نشر'}</button>
          {msg && <span role="status" style={{ color: msg.bad ? 'var(--critical)' : 'var(--good)' }}>{msg.text}</span>}
        </div>
      </form>
    </div>
  );
}

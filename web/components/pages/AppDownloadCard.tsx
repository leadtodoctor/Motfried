'use client';

import { useEffect, useState } from 'react';

interface Release { versionCode: number; versionName: string; notes: string | null }

/** The download address on this site: /api/* reaches the backend, which hands the phone the latest published build. */
const DOWNLOAD_PATH = '/api/mobile/downloads/app-latest.apk';

/**
 * رابط تحميل التطبيق: the link a company sends its callcenter so each one installs the app (open it in the phone's browser and the
 * APK downloads). Reads the public version file, so it says plainly when no build has been published yet.
 */
export function AppDownloadCard({ rep = 'callcenter' }: { rep?: string }) {
  const [release, setRelease] = useState<Release | null | undefined>(undefined);
  const [link, setLink] = useState(DOWNLOAD_PATH);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLink(`${window.location.origin}${DOWNLOAD_PATH}`);
    fetch('/api/mobile/downloads/version.json', { cache: 'no-store' })
      .then(async (r) => (r.ok ? setRelease((await r.json()) as Release) : setRelease(null)))
      .catch(() => setRelease(null));
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('انسخ اللينك ده', link);
    }
  }

  const ready = !!release;
  return (
    <section className="card app-dl" aria-label="رابط تحميل التطبيق">
      <div className="app-dl-icon" aria-hidden="true"><span className="material-symbols-outlined">android</span></div>
      <div className="app-dl-body">
        <h3>رابط تحميل التطبيق</h3>
        {release === undefined && <p className="hint">بيتأكد من آخر نسخة…</p>}
        {release === null && <p className="app-dl-none">لسه مفيش نسخة من التطبيق اترفعت - اللينك هيشتغل أول ما النسخة تترفع.</p>}
        {ready && (
          <p className="hint">
            ابعت اللينك ده لكل {rep}: يفتحه من متصفح الموبايل والتطبيق ينزل على طول (نسخة {release!.versionName}).
          </p>
        )}
        <code dir="ltr" className="app-dl-link">{link}</code>
      </div>
      <div className="app-dl-actions">
        <button type="button" className="primary" onClick={copy} disabled={!ready}>{copied ? 'اتنسخ ✓' : 'انسخ اللينك'}</button>
        {ready && <a className="btn" href={link}>نزّله</a>}
      </div>
    </section>
  );
}

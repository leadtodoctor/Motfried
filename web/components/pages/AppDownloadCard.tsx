'use client';

import { useEffect, useState } from 'react';
import { showToCopy } from '../ui/ConfirmHost';

interface Release { versionCode: number; versionName: string; notes: string | null }

/** A short, plain code for the company's download link (same company, same code); it reveals nothing about the servers. */
function shortCode(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  let g = 0x9e3779b1;
  for (let i = seed.length - 1; i >= 0; i--) g = Math.imul(g ^ seed.charCodeAt(i), 0x85ebca6b) >>> 0;
  return (h.toString(36) + g.toString(36)).slice(0, 10);
}

/**
 * The Setters' app: one button that copies a short link (/a/<code>). A Setter opens it on the phone and the app downloads
 * straight away. The address itself is not shown; the card only says which app it is and whether it is ready.
 */
export function AppDownloadCard({ rep = 'Call Center', companyId = '' }: { rep?: string; companyId?: string }) {
  const [release, setRelease] = useState<Release | null | undefined>(undefined);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLink(`${window.location.origin}/a/${shortCode(companyId || window.location.host)}`);
    fetch('/api/mobile/downloads/version.json', { cache: 'no-store' })
      .then(async (r) => (r.ok ? setRelease((await r.json()) as Release) : setRelease(null)))
      .catch(() => setRelease(null));
  }, [companyId]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      await showToCopy('رابط تحميل التطبيق', link);
    }
  }

  const ready = !!release;
  return (
    <section className="card app-dl" aria-label={`تطبيق الـ ${rep}`}>
      <div className="app-dl-icon" aria-hidden="true"><span className="material-symbols-outlined">android</span></div>
      <div className="app-dl-body">
        <h3>تطبيق الـ {rep}</h3>
        <p className={ready ? 'hint' : 'app-dl-none'}>
          {release === undefined ? '…' : ready ? `نسخة ${release!.versionName}` : 'لا توجد نسخة مرفوعة بعد'}
        </p>
      </div>
      <div className="app-dl-actions">
        <button type="button" className="primary" onClick={copy} disabled={!ready || !link}>{copied ? 'تم النسخ ✓' : 'نسخ رابط التحميل'}</button>
      </div>
    </section>
  );
}

'use client';

import { clinicLink } from '../../lib/clinic-link';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import { ClinicBoard, type ClinicData } from './ClinicBoard';
import { Select } from '../ui/Select';

interface Preview extends ClinicData { portal: { slug: string; url: string; enabled: boolean; lastSeenAt: string | null } | null }

/**
 * صفحات العيادات: each doctor's page exactly as the doctor sees it behind their password (the campaign's leads and what
 * became of each, and the bookings coming up), with the link to send them.
 */
export function ClinicPagesView({ doctors, canManage }: { doctors: Doctor[]; canManage: boolean }) {
  const t = useTerms();
  const [doctorId, setDoctorId] = useState(doctors[0] ? String(doctors[0].id) : '');
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!doctorId) return;
    setBusy(true);
    try { setData(await apiRequest<Preview>(`/doctors/${doctorId}/portal/bookings`)); setError(null); }
    catch (e) { setData(null); setError(e instanceof Error ? e.message : 'حدثت مشكلة، حاول مرة أخرى'); }
    finally { setBusy(false); }
  }, [doctorId]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);

  const url = data?.portal ? clinicLink(data.portal.slug) : '';
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link is on screen to copy by hand */ }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="cr-card cr-pick">
        <label className="cr-pick-doctor">
          <span>{withAl(t.unit)}</span>
          <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
            {doctors.length === 0 && <option value="">لا يوجد {t.units}</option>}
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        {data?.portal?.enabled && (
          <div className="cr-link">
            <span>رابط {withAl(t.unit)}</span>
            <code dir="ltr">{url}</code>
            <button type="button" className="cr-btn" onClick={copy}>{copied ? 'تم النسخ ✓' : 'نسخ الرابط'}</button>
            <a className="cr-btn" href={url} target="_blank" rel="noreferrer">فتح الرابط ↗</a>
          </div>
        )}
        {data && !data.portal && (
          <p className="cr-note">
            لا يوجد رابط بعد لصفحة {withAl(t.unit)}، ولن يتمكن من فتحها حتى يُنشأ له رابط وكلمة مرور
            {canManage ? <> من <Link href={`/doctors/${doctorId}`}>صفحة {withAl(t.unit)}</Link></> : ''}.
          </p>
        )}
        {data?.portal && !data.portal.enabled && <p className="cr-note">رابط {withAl(t.unit)} متوقف حاليًا، ولن يتمكن من فتحه.</p>}
        {error && <p className="cr-note" role="alert">{error}</p>}
      </section>
      {!data && !error && doctorId && <p className="cr-empty">جارٍ التحميل…</p>}
      {data && <ClinicBoard data={data} onRefresh={load} busy={busy} />}
    </div>
  );
}

'use client';

import { clinicLink } from '../../lib/clinic-link';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { useTerms } from '../shell/TermsProvider';
import { withAl } from '../../lib/terms';
import { ClinicBoard, type CampaignWindow, type ClinicData } from './ClinicBoard';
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
  const [win, setWin] = useState<CampaignWindow | null>(null);

  const load = useCallback(async () => {
    if (!doctorId) return;
    setBusy(true);
    const qs = win ? `?from=${win.from ?? ''}&to=${win.to ?? ''}` : '';
    try { setData(await apiRequest<Preview>(`/doctors/${doctorId}/portal/bookings${qs}`)); setError(null); }
    catch (e) { setData(null); setError(e instanceof Error ? e.message : 'حدثت مشكلة، حاول مرة أخرى'); }
    finally { setBusy(false); }
  }, [doctorId, win]);
  useEffect(() => { setData(null); }, [doctorId]);
  useEffect(() => { load(); }, [load]);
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
          <Callout
            title={`لم يُنشأ رابط لصفحة ${withAl(t.unit)} بعد`}
            text={`أنشئ رابطًا وكلمة مرور ليتمكن ${withAl(t.unit)} من متابعة حجوزاته ونتائج حملاته من صفحته الخاصة.`}
            action={canManage ? { href: `/doctors/${doctorId}#dd-portal`, label: 'إنشاء الرابط' } : undefined}
          />
        )}
        {data?.portal && !data.portal.enabled && (
          <Callout
            title={`رابط صفحة ${withAl(t.unit)} متوقف`}
            text={`لن يتمكن ${withAl(t.unit)} من فتح صفحته حتى يُعاد تفعيل الرابط.`}
            action={canManage ? { href: `/doctors/${doctorId}#dd-portal`, label: 'إدارة الرابط' } : undefined}
          />
        )}
        {error && <Callout tone="bad" title="تعذّر تحميل الصفحة" text={error} />}
      </section>
      {!data && !error && doctorId && <p className="cr-empty">جارٍ التحميل…</p>}
      {data && <ClinicBoard key={doctorId} data={data} onRefresh={load} busy={busy} onWindow={(w) => setWin((p) => (p && p.from === w.from && p.to === w.to ? p : w))} />}
    </div>
  );
}

/** A notice above the preview: an icon, a title, one line and, when there is something to do, the button that does it. */
function Callout({ title, text, action, tone = 'warn' }: { title: string; text: string; action?: { href: string; label: string }; tone?: 'warn' | 'bad' }) {
  return (
    <motion.div
      className={`cr-callout ${tone}`}
      role={tone === 'bad' ? 'alert' : 'status'}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
    >
      <span className="cr-callout-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {tone === 'bad'
            ? <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" /></>
            : <><path d="M10 13.5a4 4 0 0 0 5.7.4l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" /><path d="M14 10.5a4 4 0 0 0-5.7-.4l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" /></>}
        </svg>
      </span>
      <div className="cr-callout-body">
        <b>{title}</b>
        <span>{text}</span>
      </div>
      {action && (
        <Link href={action.href} className="cr-callout-btn">
          {action.label}
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </Link>
      )}
    </motion.div>
  );
}

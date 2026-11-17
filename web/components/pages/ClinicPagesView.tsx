'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import type { Doctor } from '../../lib/types';
import { ClinicBoard, type ClinicData } from './ClinicBoard';

interface Preview extends ClinicData { portal: { url: string; enabled: boolean; lastSeenAt: string | null } | null }

/**
 * صفحات العيادات: every doctor's clinic page as the clinic sees it - the campaign's results, booking by booking, and what happened
 * to each - previewed here without the clinic's password (GET /api/doctors/:id/portal/bookings), with a link to open the real page.
 */
export function ClinicPagesView({ doctors, canManage }: { doctors: Doctor[]; canManage: boolean }) {
  const [doctorId, setDoctorId] = useState(doctors[0] ? String(doctors[0].id) : '');
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);

  const load = useCallback(async () => {
    if (!doctorId) return;
    setBusy(true);
    try { setData(await apiRequest<Preview>(`/doctors/${doctorId}/portal/bookings`)); setError(null); }
    catch (e) { setData(null); setError(e instanceof Error ? e.message : 'حدث خطأ'); }
    finally { setBusy(false); }
  }, [doctorId]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="card ops-card">
        <button type="button" className="cb-help" onClick={() => setHelp((v) => !v)} aria-expanded={help}>؟ الصفحة دي بتعمل إيه؟</button>
        {help && (
          <p className="hint" style={{ margin: 0 }}>
            كل دكتور له صفحة خاصة بيدخلها بكلمة سر، بيشوف فيها كل حجز اتعمل لعيادته وحالته: مستني تأكيد، مؤكد، اتأجل، مردّش على التذكير، حضر، مجاش، أو ملغي - يعني نتيجة الحملة ليد بليد.
            هنا بتشوف نفس الصفحة بالظبط من غير كلمة السر. الصفحة للقراءة بس: مفيش حاجة العيادة تعملها بتغيّر حجز.
          </p>
        )}
        <div className="ops-head">
          <h3>صفحات العيادات</h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="الدكتور">
              {doctors.length === 0 && <option value="">مفيش أطباء</option>}
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            {data?.portal?.enabled && <a className="button" href={data.portal.url} target="_blank" rel="noreferrer">افتحها في تابة لوحدها ↗</a>}
          </div>
        </div>
        {data && !data.portal && (
          <p className="ops-msg bad" style={{ margin: 0 }}>
            لسه مفيش لينك للعيادة دي - الدكتور مش هيقدر يدخل لحد ما تعمله لينك وكلمة سر
            {canManage ? <> من <Link href={`/doctors/${doctorId}`}>صفحة الدكتور</Link></> : ''}.
          </p>
        )}
        {data?.portal && !data.portal.enabled && <p className="ops-msg bad" style={{ margin: 0 }}>لينك العيادة دي موقوف - الدكتور مش هيقدر يفتحه.</p>}
        {error && <p className="ops-msg bad" role="alert" style={{ margin: 0 }}>{error}</p>}
      </section>
      {data && <ClinicBoard data={data} onRefresh={load} busy={busy} />}
    </div>
  );
}

'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/http';

interface Booking { id: number; leadName: string | null; leadPhone: string | null; serviceName: string | null; scheduledFor: string; state: string; bookedByName: string | null }

const STATE: Record<string, [string, string]> = {
  attended: ['حضر', 'var(--good)'], upcoming: ['قادم', 'var(--brand-ink)'], no_show: ['لم يحضر', 'var(--critical)'],
  cancelled: ['ملغي', 'var(--text-muted)'], pending_result: ['في انتظار النتيجة', 'var(--warning)'],
};

/** The clinic's own page (/clinic/:slug): a password, then a read-only list of its bookings (token kept in memory only). */
export function ClinicPortalView({ slug }: { slug: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const password = String(new FormData(e.currentTarget).get('password') || '');
      const r = await apiRequest<{ token: string; clinic: { name: string } }>(`/clinic/${encodeURIComponent(slug)}/login`, { method: 'POST', body: { password } });
      setToken(r.token); setName(r.clinic.name);
      const res = await fetch(`/api/clinic/${encodeURIComponent(slug)}/bookings`, { headers: { authorization: `Bearer ${r.token}` }, cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'حدث خطأ');
      setRows(json.bookings ?? json);
    } catch (err) { setError(err instanceof Error ? err.message : 'حدث خطأ'); } finally { setBusy(false); }
  }

  if (!token || !rows) {
    return (
      <form onSubmit={login} style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
        <label className="hint">كلمة المرور<input name="password" type="password" required autoComplete="current-password" /></label>
        {error && <p role="alert" style={{ color: 'var(--critical)', margin: 0 }}>{error}</p>}
        <button type="submit" className="primary" disabled={busy}>{busy ? 'يدخل…' : 'دخول'}</button>
      </form>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
      <h3 style={{ margin: 0 }}>{name} — الحجوزات</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th>الميعاد</th><th>العميل</th><th>الجوال</th><th>الخدمة</th><th>الحالة</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="hint">لا يوجد حجوزات.</td></tr>}
            {rows.map((b) => {
              const s = STATE[b.state] ?? [b.state, 'inherit'];
              return (
                <tr key={b.id}>
                  <td className="nowrap">{String(b.scheduledFor).slice(0, 16).replace('T', ' ')}</td>
                  <td>{b.leadName}</td><td dir="ltr" className="nowrap">{b.leadPhone ?? '—'}</td><td>{b.serviceName ?? '—'}</td>
                  <td style={{ color: s[1], fontWeight: 600 }}>{s[0]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

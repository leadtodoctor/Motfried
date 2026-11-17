'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/http';
import { ClinicBoard, type ClinicData } from './ClinicBoard';

/** The clinic's own page (/clinic/:slug): a password, then its bookings board, refreshed every minute (token kept in memory only). */
export function ClinicPortalView({ slug }: { slug: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<ClinicData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchBoard = useCallback(async (t: string) => {
    const res = await fetch(`/api/clinic/${encodeURIComponent(slug)}/bookings`, { headers: { authorization: `Bearer ${t}` }, cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.message || 'حدث خطأ');
    setData(json as ClinicData);
  }, [slug]);

  const refresh = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    try { await fetchBoard(token); setError(null); } catch (e) { setError(e instanceof Error ? e.message : 'حدث خطأ'); } finally { setBusy(false); }
  }, [token, fetchBoard]);
  useEffect(() => { if (!token) return; const t = setInterval(refresh, 60_000); return () => clearInterval(t); }, [token, refresh]);

  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const password = String(new FormData(e.currentTarget).get('password') || '');
      const r = await apiRequest<{ token: string }>(`/clinic/${encodeURIComponent(slug)}/login`, { method: 'POST', body: { password } });
      await fetchBoard(r.token);
      setToken(r.token);
    } catch (err) { setError(err instanceof Error ? err.message : 'حدث خطأ'); } finally { setBusy(false); }
  }

  if (!token || !data) {
    return (
      <div id="login-view">
        <div className="login-card" style={{ maxWidth: 460, width: '100%' }}>
          <h2>صفحة العيادة</h2>
          <p>اكتب كلمة المرور اللي اتبعتتلك عشان تشوف حجوزات عيادتك</p>
          <form onSubmit={login} style={{ display: 'grid', gap: 12, textAlign: 'start' }}>
            <label className="hint">كلمة المرور<input name="password" type="password" required autoComplete="current-password" /></label>
            {error && <p role="alert" style={{ color: 'var(--critical)', margin: 0 }}>{error}</p>}
            <button type="submit" className="primary" disabled={busy}>{busy ? 'يدخل…' : 'دخول'}</button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <div style={{ minHeight: '100vh', background: '#0b0f15', padding: 16 }}>
      {error && <p role="alert" style={{ color: '#ef4444', margin: '0 auto 8px', maxWidth: 920 }}>{error}</p>}
      <ClinicBoard data={data} onRefresh={refresh} busy={busy} />
    </div>
  );
}

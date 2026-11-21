import Link from 'next/link';
import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import { redirect } from 'next/navigation';
import { API_URL } from '../../../lib/api';
import { getSession } from '../../../lib/server-api';
import { VerifyEmailWait } from '../../../components/auth/VerifyEmailWait';

export const dynamic = 'force-dynamic';

/** The link from the sign-up email: confirms the address on the server, then says so. */
export default async function VerifyEmailPage({ searchParams }: { searchParams: { token?: string } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : '';
  // No link: the page a new company waits on until its owner confirms the address.
  if (!token) {
    const session = await getSession();
    if (session.kind === 'anonymous') redirect('/login');
    if (session.kind !== 'user' || session.me.email_verified !== false) redirect('/');
    return (
      <AuthShell>
        <VerifyEmailWait email={session.me.email} />
      </AuthShell>
    );
  }
  let ok = false;
  let message = 'الرابط مش صحيح';
  let email = '';
  if (token) {
    try {
      const res = await fetch(`${API_URL}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      ok = res.ok;
      email = String(body?.email ?? '');
      if (!ok && typeof body?.message === 'string') message = body.message;
    } catch {
      message = 'مقدرناش نوصل للسيرفر - حاول تاني بعد شوية';
    }
  }
  return (
    <AuthShell>
      <div className="login-card">
        <h2>{ok ? 'اتأكد الإيميل ✓' : 'مقدرناش نأكد الإيميل'}</h2>
        {ok ? (
          <p>الإيميل <b dir="ltr">{email}</b> اتأكد. تقدر تكمّل شغلك.</p>
        ) : (
          <p>{message}</p>
        )}
        <Link href="/" className="btn primary" style={{ width: '100%', justifyContent: 'center' }}>{ok ? 'افتح الداشبورد' : 'رجوع'}</Link>
      </div>
    </AuthShell>
  );
}

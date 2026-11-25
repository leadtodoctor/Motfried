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
  let message = 'رابط التأكيد غير صالح.';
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
      message = 'تعذّر الاتصال بالخادم. يُرجى المحاولة بعد قليل.';
    }
  }
  return (
    <AuthShell>
      <div className="login-card">
        <h2>{ok ? 'تم تأكيد بريدك الإلكتروني' : 'تعذّر تأكيد البريد الإلكتروني'}</h2>
        {ok ? (
          <p>تم تأكيد البريد <b dir="ltr">{email}</b> بنجاح، ويمكنك الآن الدخول إلى لوحة التحكم.</p>
        ) : (
          <p>{message}</p>
        )}
        <Link href="/" className="btn primary" style={{ width: '100%', justifyContent: 'center' }}>{ok ? 'الانتقال إلى لوحة التحكم' : 'العودة'}</Link>
      </div>
    </AuthShell>
  );
}

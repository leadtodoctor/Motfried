import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import { redirect } from 'next/navigation';
import { ResetPasswordForm } from '../../../components/auth/ResetPasswordForm';
import { API_URL } from '../../../lib/api';

export const dynamic = 'force-dynamic';

/** The link is checked on the server BEFORE the form is shown; a refused link goes back to sign-in with the reason. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : '';
  if (!token) redirect('/login?reset_error=invalid');
  let code = 'invalid';
  let email = '';
  try {
    const res = await fetch(`${API_URL}/api/auth/reset-password/${encodeURIComponent(token)}`, { cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (res.ok) email = String(body?.email ?? '');
    else code = String(body?.code ?? 'invalid');
  } catch {
    code = 'invalid';
  }
  if (!email) redirect(`/login?reset_error=${encodeURIComponent(code)}`);

  return (
    <AuthShell>
      <div className="login-card">
        <h2>كلمة مرور جديدة</h2>
        <p dir="ltr" style={{ unicodeBidi: 'plaintext' }}>{email}</p>
        <ResetPasswordForm token={token} />
      </div>
    </AuthShell>
  );
}

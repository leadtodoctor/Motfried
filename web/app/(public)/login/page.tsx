import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LoginForm } from '../../../components/auth/LoginForm';
import { getMe } from '../../../lib/api';
import { safeNext } from '../../../lib/redirect';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: { next?: string } }) {
  // Someone who is already signed in has no use for this page.
  const session = await getMe();
  if (session.kind === 'user') redirect(safeNext(searchParams.next));

  return (
    <AuthShell>
      <div className="login-card">
        <h2>متفرّد</h2>
        <p>لوحة تحكم المديرين</p>
        <LoginForm next={searchParams.next} />
        <p className="register-switch">
          شركة جديدة؟ <Link href="/register">سجّل شركتك</Link>
        </p>
      </div>
    </AuthShell>
  );
}

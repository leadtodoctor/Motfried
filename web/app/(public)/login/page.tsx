import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LoginForm } from '../../../components/auth/LoginForm';
import { getMe } from '../../../lib/api';
import { safeNext } from '../../../lib/redirect';
import { RESET_DONE, resetErrorMessage } from '../../../lib/password-reset';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'تسجيل الدخول — متفرّد CRM',
  description: 'ادخل إلى لوحة تحكم شركتك في متفرّد (Motafared)، نظام CRM لإدارة العملاء المحتملين وفرق المكالمات.',
  alternates: { canonical: '/login' },
};

export default async function LoginPage({ searchParams }: { searchParams: { next?: string; reset?: string; reset_error?: string } }) {
  // Someone who is already signed in has no use for this page.
  const session = await getMe();
  if (session.kind === 'user') redirect(safeNext(searchParams.next));

  return (
    <AuthShell>
      <div className="login-card">
        <h2>متفرّد</h2>
        <p>لوحة تحكم المديرين</p>
        {searchParams.reset === 'done' && <p className="notice" role="status">{RESET_DONE}</p>}
        {resetErrorMessage(searchParams.reset_error) && <p className="error" role="alert">{resetErrorMessage(searchParams.reset_error)}</p>}
        <LoginForm next={searchParams.next} />
        <p className="register-switch"><Link href="/forgot-password">نسيت كلمة المرور؟</Link></p>
        <p className="register-switch">
          شركة جديدة؟ <Link href="/register">سجّل شركتك</Link>
        </p>
      </div>
    </AuthShell>
  );
}

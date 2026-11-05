import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { RegisterForm } from '../../../components/auth/RegisterForm';
import { getMe } from '../../../lib/api';
import { serverGet } from '../../../lib/server-api';
import type { IndustryTemplate } from '../../../lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'سجّل شركتك — متفرّد' };

/** Company sign-up: public, in the sign-in page's card; someone already signed in goes to their dashboard. */
export default async function RegisterPage() {
  const session = await getMe();
  if (session.kind === 'user') redirect('/');

  const [industries, info] = await Promise.all([
    serverGet<IndustryTemplate[]>('/industries'),
    serverGet<{ trial_days: number }>('/auth/register-company'),
  ]);
  const days = info.ok ? info.data.trial_days : 0;

  return (
    <AuthShell>
      <div className="login-card register-card">
        <h2>سجّل شركتك</h2>
        <p>{days > 0 ? `جرّب ${days} يوم ببلاش، من غير كارت ومن غير التزام.` : 'جهّز شركتك في دقايق.'}</p>
        {industries.ok ? (
          <RegisterForm industries={industries.data} />
        ) : (
          <p className="error" role="alert">
            {industries.message}
          </p>
        )}
      </div>
    </AuthShell>
  );
}

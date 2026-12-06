import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { RegisterForm } from '../../../components/auth/RegisterForm';
import { getMe } from '../../../lib/api';
import { serverGet } from '../../../lib/server-api';
import type { IndustryTemplate } from '../../../lib/types';

/** Arabic count agreement for days: يوم واحد، يومان، 3–10 أيام، 11+ يومًا. */
function trialPeriod(days: number) {
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومين';
  if (days <= 10) return `${days} أيام`;
  return `${days} يومًا`;
}

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'سجّل شركتك في متفرّد CRM — تجربة مجانية 7 أيام',
  description: 'أنشئ حساب شركتك في متفرّد (Motafared)، نظام CRM عربي لإدارة العملاء المحتملين وفرق المكالمات، وابدأ تجربة مجانية لمدة 7 أيام دون بطاقة دفع.',
  alternates: { canonical: '/register' },
};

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
        <h2>تسجيل شركة جديدة</h2>
        <p>{days > 0 ? `جرّب المنصة مجانًا لمدة ${trialPeriod(days)}، لفترة محدودة.` : 'أنشئ حساب شركتك في دقائق.'}</p>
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

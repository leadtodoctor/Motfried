import { AuthShell } from '../../components/auth/AuthShell';
import { redirect } from 'next/navigation';
import { ChangePasswordForm } from '../../components/auth/ChangePasswordForm';
import { getMe } from '../../lib/api';

export const dynamic = 'force-dynamic';

export default async function ChangePasswordPage() {
  const session = await getMe();
  if (session.kind === 'anonymous' || session.kind === 'error') redirect('/login');
  const forced = session.kind === 'must-change';

  return (
    <AuthShell>
      <div className="login-card">
        <h2>غيّر كلمة السر</h2>
        <p>{forced ? 'يجب أن تختار كلمة سر جديدة قبل المتابعة.' : 'اختر كلمة سر جديدة. سيتم تسجيل خروجك من باقي الأجهزة.'}</p>
        <ChangePasswordForm forced={forced} />
      </div>
    </AuthShell>
  );
}

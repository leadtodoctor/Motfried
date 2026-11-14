import { AuthShell } from '../../../components/auth/AuthShell';
import '../../../components/pages/register.css';
import Link from 'next/link';
import { ForgotPasswordForm } from '../../../components/auth/ForgotPasswordForm';

export const dynamic = 'force-dynamic';

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <div className="login-card">
        <h2>نسيت كلمة المرور؟</h2>
        <p>اكتب بريدك الإلكتروني المسجّل وسنرسل لك رابطًا لاختيار كلمة مرور جديدة</p>
        <ForgotPasswordForm />
        <p className="register-switch"><Link href="/login">العودة لتسجيل الدخول</Link></p>
      </div>
    </AuthShell>
  );
}

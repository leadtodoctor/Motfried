import '../../../../components/pages/register.css';
import { ClinicPortalView } from '../../../../components/pages/ClinicPortalView';

export default function ClinicPage({ params }: { params: { slug: string } }) {
  return (
    <div id="login-view">
      <div className="login-card" style={{ maxWidth: 860, width: '100%' }}>
        <h2>صفحة العيادة</h2>
        <p>اكتب كلمة المرور التي أُرسلت إليك للاطلاع على حجوزات عيادتك</p>
        <ClinicPortalView slug={params.slug} />
      </div>
    </div>
  );
}

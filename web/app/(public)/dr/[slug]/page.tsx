import '../../../../components/pages/register.css';
import { notFound } from 'next/navigation';
import { PublicLeadForm } from '../../../../components/pages/PublicLeadForm';
import { serverGet } from '../../../../lib/server-api';

export const dynamic = 'force-dynamic';

export default async function DoctorFormPage({ params }: { params: { slug: string } }) {
  const info = await serverGet<{ doctor: { name: string; city: string | null } }>(`/dr/${encodeURIComponent(params.slug)}/info`);
  if (!info.ok) {
    if (info.status === 404) notFound();
    return <div id="login-view"><div className="login-card"><p role="alert">{info.message}</p></div></div>;
  }
  const d = info.data.doctor;
  return (
    <div id="login-view">
      <div className="login-card">
        <h2>{d.name}</h2>
        <p>{d.city ? `${d.city} — ` : ''}سجّل بياناتك وهنتواصل معاك</p>
        <PublicLeadForm slug={params.slug} />
      </div>
    </div>
  );
}

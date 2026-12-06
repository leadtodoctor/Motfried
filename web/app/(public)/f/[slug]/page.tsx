import '../../../../components/pages/register.css';
import { notFound } from 'next/navigation';
import { PublicLeadForm } from '../../../../components/pages/PublicLeadForm';
import { serverGet } from '../../../../lib/server-api';

/** A company's own page for its clients: not for search engines. */
export const metadata = { robots: { index: false, follow: false } };

export const dynamic = 'force-dynamic';

/** A campaign's registration link: the lead leaves name, phone and WhatsApp, and lands in that campaign. */
export default async function CampaignFormPage({ params }: { params: { slug: string } }) {
  const info = await serverGet<{ title: string; city: string | null; service: string | null; services?: { id: number; name: string }[]; serviceId?: number | null }>(`/f/${encodeURIComponent(params.slug)}/info`);
  if (!info.ok) {
    if (info.status === 404) notFound();
    return <div id="login-view"><div className="login-card"><p role="alert">{info.message}</p></div></div>;
  }
  const d = info.data;
  return (
    <div id="login-view">
      <div className="login-card">
        <h2>{d.title}</h2>
        <p>{d.city ? `${d.city}. ` : ''}سجّل بياناتك وسنتواصل معك</p>
        <PublicLeadForm slug={params.slug} base="f" withNote={false} services={d.services ?? []} serviceId={d.serviceId ?? null} />
      </div>
    </div>
  );
}

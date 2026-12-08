import '../../../../components/pages/register.css';
import { notFound, permanentRedirect } from 'next/navigation';
import { PublicLeadForm } from '../../../../components/pages/PublicLeadForm';
import { serverGet } from '../../../../lib/server-api';

/** A company's own page for its clients: not for search engines. */
export const metadata = { robots: { index: false, follow: false } };

export const dynamic = 'force-dynamic';

/** The address parts as typed (Next may hand them over still percent-encoded), encoded once for the API. */
const part = (raw: string) => {
  let v = raw;
  try { v = decodeURIComponent(raw); } catch { /* keep as is */ }
  return encodeURIComponent(v);
};

/** A campaign's readable registration link, /<company>/<campaign>: the same form as /f/<slug>. */
export default async function CampaignPathFormPage({ params }: { params: { company: string; campaign: string } }) {
  const api = `/f/${part(params.company)}/${part(params.campaign)}`;
  const info = await serverGet<{ title: string; city: string | null; service: string | null; services?: { id: number; name: string }[]; serviceId?: number | null; path?: string }>(`${api}/info`);
  if (!info.ok) {
    if (info.status === 404) notFound();
    return <div id="login-view"><div className="login-card"><p role="alert">{info.message}</p></div></div>;
  }
  const d = info.data;
  // an earlier address (an Arabic one from before the links turned English, or the name before a rename): go to the current one
  const here = `/${decodeURIComponent(part(params.company))}/${decodeURIComponent(part(params.campaign))}`;
  if (d.path && d.path !== here) permanentRedirect(`/${d.path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`);
  return (
    <div id="login-view">
      <div className="login-card">
        <h2>{d.title}</h2>
        <p>{d.city ? `${d.city}. ` : ''}سجّل بياناتك وسنتواصل معك</p>
        <PublicLeadForm slug="" path={`${api}/lead`} withNote={false} services={d.services ?? []} serviceId={d.serviceId ?? null} />
      </div>
    </div>
  );
}

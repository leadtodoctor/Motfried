import '../../../../components/pages/register.css';
import { ClinicPortalView } from '../../../../components/pages/ClinicPortalView';

/** A company's own page for its clients: not for search engines. */
export const metadata = { robots: { index: false, follow: false } };

export default function ClinicPage({ params }: { params: { slug: string } }) {
  return <ClinicPortalView slug={params.slug} />;
}

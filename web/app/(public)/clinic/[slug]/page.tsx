import '../../../../components/pages/register.css';
import { ClinicPortalView } from '../../../../components/pages/ClinicPortalView';

/** A company's own page for its clients: not for search engines. */
export const metadata = { robots: { index: false, follow: false } };

export default function ClinicPage({ params }: { params: { slug: string } }) {
  return <ClinicPortalView slug={plain(params.slug)} />;
}

/** The address part as the visitor typed it: an Arabic name arrives percent-encoded. */
function plain(v: string) {
  try { return decodeURIComponent(v); } catch { return v; }
}

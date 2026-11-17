import '../../../../components/pages/register.css';
import { ClinicPortalView } from '../../../../components/pages/ClinicPortalView';

export default function ClinicPage({ params }: { params: { slug: string } }) {
  return <ClinicPortalView slug={params.slug} />;
}

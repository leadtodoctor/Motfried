import '../../../../components/pages/register.css';
import '../../../../components/pages/campaigns.css';
import type { Metadata } from 'next';
import { CampaignResultsView } from '../../../../components/pages/CampaignResultsView';

export const metadata: Metadata = { title: 'نتائج الحملة — متفرّد', robots: { index: false, follow: false } };

export default function CampaignResultsPage({ params }: { params: { slug: string } }) {
  return <CampaignResultsView slug={plain(params.slug)} />;
}

/** The address part as the visitor typed it: an Arabic name arrives percent-encoded. */
function plain(v: string) {
  try { return decodeURIComponent(v); } catch { return v; }
}

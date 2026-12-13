import Link from 'next/link';
import { notFound } from 'next/navigation';
import '../../../../components/pages/campaigns.css';
import { DoctorCampaignHours } from '../../../../components/pages/DoctorCampaignHours';
import { DoctorDeleteBox } from '../../../../components/pages/DoctorDeleteBox';
import { DoctorDetailView } from '../../../../components/pages/DoctorDetailView';
import { DoctorProfileForm } from '../../../../components/pages/DoctorProfileForm';
import { EmptyState, NO_ACCESS } from '../../../../components/ui/EmptyState';
import { abilities, serverGet } from '../../../../lib/server-api';
import type { Doctor } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

export default async function DoctorPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) notFound();
  const can = await abilities();
  if (!can) return null;
  if (!can.has('doctors.manage')) return <EmptyState title={can.terms.unit} message={NO_ACCESS} />;
  const d = await serverGet<Doctor>(`/doctors/${id}`);
  if (!d.ok) {
    if (d.status === 404) notFound();
    return <EmptyState title={can.terms.unit} message={d.message} />;
  }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="section-head">
        <div><h3 style={{ fontSize: 20 }}>{d.data.name}</h3><span className="hint">{[d.data.specialty, d.data.city, d.data.phone].filter(Boolean).join(' · ')}</span></div>
        <Link className="btn" href="/doctors">رجوع للقائمة</Link>
      </div>
      <DoctorDetailView
        id={id}
        features={{ unit_portal: can.me.company?.features?.unit_portal !== false }}
        profile={<DoctorProfileForm doctor={d.data} terms={can.terms} industry={can.me.company?.industry ?? 'clinic'} canEdit={can.canWrite} />}
      />
      <DoctorCampaignHours doctor={d.data} terms={can.terms} canEdit={can.canWrite} />
      {can.me.role === 'owner' && !can.me.view_as && can.canWrite && <DoctorDeleteBox doctorId={id} doctorName={d.data.name} />}
    </div>
  );
}

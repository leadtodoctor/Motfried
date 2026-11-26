import '../../../../components/pages/pages.css';
import { RecordingsView, type RecordingRow } from '../../../../components/pages/RecordingsView';
import { EmptyState } from '../../../../components/ui/EmptyState';
import type { PlatformCompany } from '../../../../lib/platform';
import { serverGet } from '../../../../lib/server-api';
import { Select } from '../../../../components/ui/Select';

export const dynamic = 'force-dynamic';

/**
 * تسجيلات المكالمات for the platform administrator: any company's recorded calls, whenever needed. The company still sees
 * its own on its تسجيلات المكالمات page; the files are the same, kept per company in the private bucket.
 */
export default async function PlatformRecordingsPage({ searchParams }: { searchParams: { company?: string } }) {
  const companies = await serverGet<PlatformCompany[]>('/companies');
  if (!companies.ok) return <EmptyState title="تسجيلات المكالمات" message={companies.message} />;
  const list = [...companies.data].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const companyId = list.some((c) => c.id === searchParams.company) ? searchParams.company! : list[0]?.id;
  const res = companyId ? await serverGet<{ total: number; items: RecordingRow[] }>(`/recordings?company_id=${encodeURIComponent(companyId)}`) : null;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <form method="get" className="card" style={{ padding: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="hint" style={{ display: 'grid', gap: 4 }}>
          الشركة
          <Select name="company" defaultValue={companyId} style={{ minWidth: 240 }}>
            {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <button type="submit" className="primary">اعرض تسجيلاتها</button>
      </form>
      {!companyId && <EmptyState title="تسجيلات المكالمات" message="لا توجد شركات بعد." />}
      {res && !res.ok && <EmptyState title="تسجيلات المكالمات" message={res.message} />}
      {res?.ok && <RecordingsView key={companyId} initial={res.data.items} total={res.data.total} companyId={companyId} />}
    </div>
  );
}

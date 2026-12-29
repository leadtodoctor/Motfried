import '../../../../components/pages/leads.css';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LeadRecordings } from '../../../../components/pages/LeadRecordings';
import type { RecordingRow } from '../../../../components/pages/RecordingsView';
import { CopyPhone } from '../../../../components/ui/CopyPhone';
import { LeadStatusEditor } from '../../../../components/pages/LeadStatusEditor';
import { PlanLeadButton, type PlanLead } from '../../../../components/pages/PlanLeadStarter';
import { formatDate } from '../../../../lib/billing';
import { SOURCE_LABEL, STATUS_COLOR, repeatWarning, statusLabel, type LeadRow } from '../../../../lib/leads';
import { withAl, type Terms } from '../../../../lib/terms';
import { abilities, serverGet } from '../../../../lib/server-api';
import type { LeadStatus as CompanyStatus } from '../../../../lib/campaigns';
import type { Service } from '../../../../lib/types';

export const dynamic = 'force-dynamic';

interface ActivityEvent {
  at: string;
  kind: string;
  by?: string | null;
  source?: string | null;
  outcome?: string;
  label?: string | null;
  call_kind?: string;
  note?: string | null;
  reason?: string | null;
  from?: string | null;
  to?: string | null;
  remind_at?: string | null;
  scheduled_for?: string | null;
  next_on?: string | null;
}

function describe(e: ActivityEvent, bookingWord: string, terms: Terms): string {
  switch (e.kind) {
    case 'created': return `سُجّل${e.source ? ` (${SOURCE_LABEL[e.source] ?? e.source})` : ''}`;
    case 'call_result':
      if (e.call_kind === 'manual') return `تغيّرت الحالة إلى «${e.label || statusLabel(e.outcome ?? '', terms)}»`;
      return `نتيجة مكالمة: ${e.label || statusLabel(e.outcome ?? '', terms)}`;
    case 'handover': return `حُوِّل${e.from ? ` من ${e.from}` : ''}${e.to ? ` إلى ${e.to}` : ''}${e.reason ? ` — ${e.reason}` : ''}`;
    case 'doctor_change': return `تغيّر ${withAl(terms.unit)}${e.from ? ` من ${e.from}` : ''} إلى ${e.to}`;
    case 'reminder': return `متابعة لاحقة${e.remind_at ? ` ${formatDate(e.remind_at)}` : ''}${e.reason ? ` — ${e.reason}` : ''}`;
    case 'booking': return `${bookingWord}${e.scheduled_for ? ` ${formatDate(e.scheduled_for)}` : ''}`;
    case 'plan_followup': return `متابعة الخطة: ${e.label ?? e.outcome ?? ''}${e.note ? ` — ${e.note}` : ''}`;
    default: return e.kind;
  }
}

export default async function LeadProfilePage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) notFound();
  const ab = await abilities();
  const canHear = !!ab?.has('recordings.manage');
  const [lead, activity, recordings, plan, statuses, services] = await Promise.all([
    serverGet<LeadRow & { whatsapp_count?: number }>(`/leads/${id}`),
    serverGet<ActivityEvent[]>(`/leads/${id}/activity`),
    canHear ? serverGet<{ items: RecordingRow[] }>(`/recordings?lead_id=${id}`) : Promise.resolve(null),
    // «بدأ الخطة العلاجية» on any lead: the server answers allowed only for a clinic's CRM Admin
    ab?.has('leads.manage') ? serverGet<{ allowed: boolean; lead: PlanLead | null }>(`/plan-leads/${id}`) : Promise.resolve(null),
    serverGet<{ statuses: CompanyStatus[] }>('/lead-statuses'),
    serverGet<Service[]>('/services'),
  ]);
  if (!lead.ok) {
    if (lead.status === 404) notFound();
    return <p className="hint" role="alert">{lead.message}</p>;
  }
  const l = lead.data;
  const terms = ab!.terms;
  const wa = (l.whatsapp_phone || l.phone).replace(/\D/g, '');

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="section-head">
        <div>
          <h3 style={{ fontSize: 20 }}>{l.name}</h3>
          <span className="badge" style={{ color: STATUS_COLOR[l.status] }}>{statusLabel(l.status, terms)}</span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <a className="btn primary" href={`tel:${l.phone}`}>اتصال</a>
          <a className="btn" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">واتساب</a>
          <Link className="btn" href="/leads">رجوع للقائمة</Link>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <section className="card" style={{ padding: 16 }}>
          <h3>البيانات</h3>
          <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 16px', margin: 0 }}>
            <dt className="hint">الجوال</dt><dd style={{ margin: 0, textAlign: 'end' }}><CopyPhone phone={l.phone} /></dd>
            {l.alt_phone && (<><dt className="hint">{l.alt_name || 'رقم آخر'}</dt><dd dir="ltr" style={{ margin: 0, textAlign: 'end' }}>{l.alt_phone}</dd></>)}
            <dt className="hint">{terms.unit}</dt><dd style={{ margin: 0 }}>{l.doctor_name}</dd>
            <dt className="hint">الحملة</dt><dd style={{ margin: 0 }}>{l.campaign_name}{(l.version ?? 1) > 1 && <span className="lead-version" title="سجّل هذا الشخص من قبل؛ هذه نسخة تسجيله الجديدة">v{l.version}{l.source ? ` · ${SOURCE_LABEL[l.source] ?? l.source}` : ''}</span>}{l.contacted_before && <span className="lead-version" style={{ color: 'var(--success)', background: 'color-mix(in srgb, var(--success) 14%, transparent)' }}>تم التواصل معه من قبل</span>}{repeatWarning(l) && <span className="lead-version" title="التكرار من العميل نفسه وليس من النظام" style={{ color: 'var(--warning)', background: 'var(--warning-soft)', fontWeight: 600 }}>{repeatWarning(l)}</span>}</dd>
            <dt className="hint">المسؤول</dt><dd style={{ margin: 0 }}>{l.owner_name || 'غير موزّع'}</dd>
            <dt className="hint">المصدر</dt><dd style={{ margin: 0 }}>{SOURCE_LABEL[l.source ?? 'unknown'] ?? l.source}</dd>
            <dt className="hint">تاريخ التسجيل</dt><dd style={{ margin: 0 }}>{formatDate(l.created_at)}</dd>
          </dl>
        </section>

        <section className="card" style={{ padding: 16 }}>
          <h3>تحديث</h3>
          {ab!.canWrite ? (
            <LeadStatusEditor
              lead={l}
              terms={terms}
              statuses={statuses.ok ? statuses.data.statuses : []}
              services={services.ok ? services.data : []}
            />
          ) : (
            <p className="hint">{l.notes || 'لا يوجد ملاحظات.'}</p>
          )}
          {plan?.ok && plan.data.allowed && plan.data.lead && ab!.canWrite && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--gridline)', display: 'grid', gap: 6 }}>
              <span className="hint">{terms.plan}</span>
              <PlanLeadButton lead={plan.data.lead} planWord={terms.plan} />
            </div>
          )}
        </section>
      </div>

      {recordings && (
        <section className="card" style={{ padding: 16 }}>
          <h3>تسجيلات المكالمات</h3>
          {recordings.ok ? <LeadRecordings rows={recordings.data.items} /> : <p className="hint" role="alert">{recordings.message}</p>}
        </section>
      )}

      <section className="card" style={{ padding: 16 }}>
        <h3>سجل النشاط</h3>
        {!activity.ok ? (
          <p className="hint" role="alert">{activity.message}</p>
        ) : activity.data.length === 0 ? (
          <p className="hint">لا يوجد نشاط بعد.</p>
        ) : (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
            {activity.data.map((e, i) => (
              <li key={i} style={{ display: 'flex', gap: 12, borderBottom: '1px solid var(--gridline)', paddingBottom: 10 }}>
                <span className="hint nowrap" style={{ minWidth: 130 }}>{formatDate(e.at)}</span>
                <span>{describe(e, terms.booking, terms)}{e.by ? <span className="hint"> · {e.by}</span> : null}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/**
 * The leads page (the original's #/leads) on /api/leads: its rows, filters and the original's words and colours
 * for each status.
 */
import { formatDate } from './billing';
import { withAl, type Terms } from './terms';

export const LEAD_STATUSES = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up', 'booked', 'examined', 'no_show', 'not_interested', 'unreachable'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** The original's STATUS_LABELS; "تم الكشف" follows the company's word for attending. */
export function statusLabel(s: string, t: Terms): string {
  const labels: Record<string, string> = {
    new: 'لسه ما اتكلّمش',
    no_answer: 'لم يرد',
    very_interested: 'مهتم جداً',
    interested: 'مهتم',
    not_interested: 'غير مهتم',
    booked: `تم ${withAl(t.booking)}`,
    examined: t.attended === 'اتكشف' ? 'تم الكشف' : t.attended,
    no_show: 'محضرش',
    follow_up: 'متابعة لاحقة',
    unreachable: 'مقفول - مبيردش',
  };
  return labels[s] ?? s;
}

/** The original's STATUS_COLORS. */
export const STATUS_COLOR: Record<string, string> = {
  new: 'var(--text-muted)',
  no_answer: 'var(--text-muted)',
  very_interested: 'var(--good)',
  interested: 'var(--blue)',
  not_interested: 'var(--critical)',
  booked: 'var(--aqua)',
  examined: 'var(--violet)',
  no_show: 'var(--critical)',
  follow_up: 'var(--warning)',
  unreachable: 'var(--text-muted)',
};

export const SOURCE_LABEL: Record<string, string> = {
  manual_admin: 'اتضاف بالإيد',
  manual_rep: 'ضافه موظف',
  upload: 'من شيت',
  sheet: 'من Google Sheet',
  public_form: 'من اللينك',
  unknown: 'مش معروف',
};

/** GET /api/leads row. */
export interface LeadRow {
  id: number;
  name: string;
  phone: string;
  whatsapp_phone: string | null;
  alt_name: string | null;
  alt_phone: string | null;
  status: LeadStatus;
  source: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  campaign_id: number;
  campaign_name: string;
  doctor_id: number;
  doctor_name: string;
  service_id: number | null;
  notes: string | null;
  created_at: string;
}

export interface LeadPage {
  leads: LeadRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface LeadCounts {
  total: number;
  by_status: Partial<Record<LeadStatus, number>>;
  unassigned_live: number;
}

export interface LeadFilters {
  q: string;
  status: string;
  source: string;
  owner: string;
  doctor_id: string;
  campaign_id: string;
  page: number;
}

export const EMPTY_FILTERS: LeadFilters = { q: '', status: '', source: '', owner: '', doctor_id: '', campaign_id: '', page: 1 };
export const PAGE_SIZE = 50;

/** The filters as the API's query string; empty values are left out. */
export function leadQuery(f: LeadFilters, opts: { withStatus?: boolean; paged?: boolean } = { withStatus: true, paged: true }): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (opts.withStatus !== false && f.status) p.set('status', f.status);
  if (f.source) p.set('source', f.source);
  if (f.owner) p.set('owner', f.owner);
  if (f.doctor_id) p.set('doctor_id', f.doctor_id);
  if (f.campaign_id) p.set('campaign_id', f.campaign_id);
  if (opts.paged !== false) {
    p.set('limit', String(PAGE_SIZE));
    p.set('offset', String((Math.max(1, f.page) - 1) * PAGE_SIZE));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** GET /api/leads/:id/activity item. */
export interface LeadEvent {
  at: string;
  kind: 'created' | 'call_result' | 'handover' | 'reminder' | 'booking';
  by?: string | null;
  source?: string | null;
  outcome?: string;
  from?: string | null;
  to?: string | null;
  reason?: string | null;
  remind_at?: string;
  scheduled_for?: string;
}

/** One line of the timeline in plain Arabic. */
export function eventText(e: LeadEvent, t: Terms): string {
  switch (e.kind) {
    case 'created':
      return `اتسجل${e.source ? ` (${SOURCE_LABEL[e.source] ?? e.source})` : ''}`;
    case 'call_result':
      return `نتيجة مكالمة: ${statusLabel(e.outcome ?? '', t)}${e.by ? ` — ${e.by}` : ''}`;
    case 'handover':
      return e.to ? `اتنقل ${e.from ? `من ${e.from} ` : ''}لـ${e.to}` : `رجع للمخزون${e.from ? ` من ${e.from}` : ''}`;
    case 'reminder':
      return `متابعة يوم ${formatDate(e.remind_at)}${e.reason ? `: ${e.reason}` : ''}${e.by ? ` — ${e.by}` : ''}`;
    case 'booking':
      return `${t.booking} يوم ${formatDate(e.scheduled_for)}${e.by ? ` — ${e.by}` : ''}`;
    default:
      return e.kind;
  }
}

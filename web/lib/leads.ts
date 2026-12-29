/**
 * The leads page (the original's #/leads) on /api/leads: its rows, filters and the original's words and colours
 * for each status.
 */
import { formatDate } from './billing';
import { outcomeLabel, withAl, type Terms } from './terms';

export const LEAD_STATUSES = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up', 'booked', 'examined', 'no_show', 'not_interested', 'unreachable'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** The company's own word for each status (settings → المصطلحات → الحالات). */
export function statusLabel(s: string, t: Terms): string {
  if (s === ARCHIVED) return 'محذوف';
  return outcomeLabel(s, t);
}

/** «حذف» never removes a lead: it moves here, with its whole history, and can be restored (POST /leads/:id/restore). */
export const ARCHIVED = 'archived';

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
  archived: 'var(--text-muted)',
};

export const SOURCE_LABEL: Record<string, string> = {
  manual_admin: 'أُضيف يدويًا',
  manual_rep: 'أضافه الكول سنتر',
  upload: 'من شيت',
  sheet: 'من Google Sheet',
  public_form: 'من الرابط',
  unknown: 'غير معروف',
};

/** GET /api/leads row. */
export interface LeadRow {
  id: number;
  name: string;
  phone: string;
  whatsapp_phone: string | null;
  alt_name: string | null;
  alt_phone: string | null;
  status: LeadStatus | 'archived';
  /** The company's own status the last call ended on (its word), when one was picked. */
  status_label?: string | null;
  status_color?: string | null;
  /** The company's own status (lead_statuses.id) the lead carries, if any. */
  status_id?: number | null;
  source: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  campaign_id: number;
  campaign_name: string;
  /** The person's registration this lead is: 1 for the first, 2, 3… for each later one (a lead of its own). */
  version?: number;
  /** «تم التواصل معه من قبل»: the call center reached this person before. */
  contacted_before?: boolean;
  /** A later version: how many times the client registered in this campaign (versions and repeats). */
  registrations?: number;
  /** A later version: the client's live booking on an earlier one, Cairo wall time «2026-12-20 05:00». */
  booked_before_at?: string | null;
  /** The client's registrations in other campaigns (another doctor's ad): «فلان · حملة … (مع فلانة، مهتم)». */
  also_in?: string[];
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
  by_status: Partial<Record<LeadStatus | 'archived', number>>;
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
  kind: 'created' | 'call_result' | 'handover' | 'doctor_change' | 'reminder' | 'booking' | 'archived';
  by?: string | null;
  source?: string | null;
  outcome?: string;
  from?: string | null;
  to?: string | null;
  reason?: string | null;
  remind_at?: string;
  scheduled_for?: string;
  /** call_result: 'lead' (a call), 'manual' (set by hand) or 'reminder'. */
  call_kind?: string;
  /** call_result: the company's own word for the status, when one of its list was picked. */
  label?: string | null;
}

/** One line of the timeline in plain Arabic. */
export function eventText(e: LeadEvent, t: Terms): string {
  switch (e.kind) {
    case 'created':
      return `سُجِّل${e.source ? ` (${SOURCE_LABEL[e.source] ?? e.source})` : ''}`;
    case 'call_result':
      if (e.outcome === 'reopened') return `أُعيد إلى قائمة العمل${e.by ? ` — ${e.by}` : ''}`;
      if (e.call_kind === 'manual') return `تغيّرت الحالة إلى «${e.label || statusLabel(e.outcome ?? '', t)}»${e.by ? ` — ${e.by}` : ''}`;
      return `نتيجة مكالمة: ${e.label || statusLabel(e.outcome ?? '', t)}${e.by ? ` — ${e.by}` : ''}`;
    case 'handover':
      return e.to ? `نُقل ${e.from ? `من ${e.from} ` : ''}لـ${e.to}` : `رجع للمخزون${e.from ? ` من ${e.from}` : ''}`;
    case 'doctor_change':
      return `تغيّر ${withAl(t.unit)}${e.from ? ` من ${e.from}` : ''} إلى ${e.to}${e.by ? ` — ${e.by}` : ''}`;
    case 'reminder':
      return `متابعة يوم ${formatDate(e.remind_at)}${e.reason ? `: ${e.reason}` : ''}${e.by ? ` — ${e.by}` : ''}`;
    case 'booking':
      return `${t.booking} يوم ${formatDate(e.scheduled_for)}${e.by ? ` — ${e.by}` : ''}`;
    case 'archived':
      return `حُذف (نُقل إلى المحذوفين)${e.by ? ` — ${e.by}` : ''}`;
    default:
      return e.kind;
  }
}

const ORDINALS: Record<number, string> = { 2: 'الثانية', 3: 'الثالثة', 4: 'الرابعة', 5: 'الخامسة', 6: 'السادسة' };

/**
 * The warning on a later version: the client registered again in the same campaign (the repeat is theirs, not the
 * system's), and is already booked on an earlier version. Null when neither applies.
 */
export function repeatWarning(l: { registrations?: number; booked_before_at?: string | null; also_in?: string[] }): string | null {
  const parts: string[] = [];
  const n = l.registrations ?? 1;
  if (n >= 2) parts.push(`سجّل العميل للمرة ${ORDINALS[n] ?? `رقم ${n}`} في هذه الحملة`);
  if (l.booked_before_at) parts.push(`محجوز بالفعل: ${l.booked_before_at}`);
  if (l.also_in?.length) parts.push(`مسجّل أيضًا في: ${l.also_in.join('، ')}`);
  return parts.length ? `⚠️ ${parts.join(' · ')}` : null;
}

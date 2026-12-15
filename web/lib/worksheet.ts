import { matchesQuery } from './search';

export { fold } from './search';

/**
 * متابعة العملاء (the original's #/worksheet) on /api/worksheet: the rows the API derives, the status colours, and
 * the search box's matching, which runs over every row already loaded (the original's worksheetMatches).
 */

export const WORKSHEET_STATUSES = [
  'booked', 'attended', 'no_show', 'not_interested', 'unreachable', 'follow_up', 'interested',
  'needs_call', 'in_pool', 'call_again', 'done_today', 'whatsapp', 'review',
] as const;
export type WorksheetStatus = (typeof WORKSHEET_STATUSES)[number];

/** GET /api/worksheet row: every value is computed by the API, the page only lays it out. */
export interface WorksheetRow {
  leadId: number;
  name: string;
  whatsappPhone: string;
  phone: string;
  altName: string;
  altPhone: string;
  notes: string;
  source: string;
  doctor: string;
  service: string;
  bookingNotes: string;
  caseName: string;
  called: string;
  answered: string;
  attempts: string[];
  whatsappContacted: string;
  lastContact: string;
  lastCallDirection: string;
  lastCallDuration: string;
  interest: string;
  booked: string;
  appointmentDate: string;
  appointmentTime: string;
  statusKey: WorksheetStatus;
  status: string;
  calledBy: string;
  rep: string;
}

/** One page of the sheet: the server sends at most `limit` (10,000) rows a page, and how many match in all. */
export interface WorksheetData {
  rows: WorksheetRow[];
  count: number;
  total: number;
  page: number;
  pages: number;
  limit: number;
}

/**
 * The original's WORKSHEET_STATUS_TONE, by key rather than by Arabic text (the words follow the company's terms).
 * The status is the column a manager scans for, so it carries the only colour in the row.
 */
export const STATUS_TONE: Partial<Record<WorksheetStatus, string>> = {
  booked: 'tone-good',
  attended: 'tone-good',
  interested: 'tone-brand',
  call_again: 'tone-warning',
  needs_call: 'tone-warning',
  whatsapp: 'tone-warning',
  unreachable: 'tone-critical',
  not_interested: 'tone-muted',
};

/** What the server-side filters are: the leads list's own (unit, campaign, rep). */
export interface WorksheetFilters {
  doctor_id: string;
  campaign_id: string;
  owner: string;
}
export const EMPTY_WORKSHEET_FILTERS: WorksheetFilters = { doctor_id: '', campaign_id: '', owner: '' };

/** The filters as a query string, plus the search words and the server page when given. */
export function worksheetQuery(f: WorksheetFilters, extra: { q?: string; page?: number } = {}): string {
  const p = new URLSearchParams();
  if (f.doctor_id) p.set('doctor_id', f.doctor_id);
  if (f.campaign_id) p.set('campaign_id', f.campaign_id);
  if (f.owner) p.set('owner', f.owner);
  if (extra.q?.trim()) p.set('q', extra.q.trim());
  if (extra.page && extra.page > 1) p.set('page', String(extra.page));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/**
 * Whether a row matches the search box. Every text column takes part, so "تقويم" finds the service and "لم يرد"
 * finds the note as readily as a name does; four or more digits are matched against the phones, so a number pasted
 * with spaces or +20 still finds its row.
 */
export function worksheetMatches(r: WorksheetRow, query: string): boolean {
  return matchesQuery(
    query,
    [r.name, r.altName, r.caseName, r.source, r.service, r.notes, r.bookingNotes, r.status, r.interest, r.calledBy, r.rep, r.appointmentDate, r.lastContact, ...r.attempts],
    [r.phone, r.whatsappPhone, r.altPhone],
  );
}

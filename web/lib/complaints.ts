/** «الشكاوى والاقتراحات» sent from the app, as the platform admin sees them. */

export type ComplaintKind = 'app' | 'general' | 'suggestion';
export type ComplaintStatus = 'new' | 'reviewing' | 'done';

export interface Complaint {
  id: number;
  kind: ComplaintKind;
  body: string;
  status: ComplaintStatus;
  admin_note: string | null;
  app_version: string | null;
  created_at: string;
  updated_at: string | null;
  /** A signed link to the picture, valid for an hour after the page loads. */
  image_url: string | null;
  company: { id: string; name: string };
  user: { id: string; name: string | null; email: string | null; phone: string | null; role: string | null; role_name: string | null };
}

export interface ComplaintCounts {
  new: number;
  reviewing: number;
  done: number;
  total: number;
}

export const KIND_LABEL: Record<ComplaintKind, string> = {
  app: 'مشكلة في التطبيق',
  general: 'مشكلة عامة',
  suggestion: 'اقتراح',
};

export const STATUS_META: Record<ComplaintStatus, { label: string; tone: 'critical' | 'warning' | 'good' }> = {
  new: { label: 'جديدة', tone: 'critical' },
  reviewing: { label: 'قيد المراجعة', tone: 'warning' },
  done: { label: 'تمت', tone: 'good' },
};

/** Day and time in Cairo, e.g. «15 ديسمبر 2026، 5:57 م». */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(d);
}

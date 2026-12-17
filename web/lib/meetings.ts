/** «احجز موعدًا»: a meeting a company books from its billing page when no plan fits it. */

export type MeetingStatus = 'new' | 'confirmed' | 'done' | 'cancelled';

export interface MeetingRequest {
  id: number;
  /** YYYY-MM-DD, a Cairo calendar day. */
  meeting_date: string;
  /** HH:MM, Cairo time. */
  meeting_time: string;
  contact_phone: string | null;
  note: string | null;
  status: MeetingStatus;
  /** The platform's note, shown to the company too. */
  admin_note: string | null;
  created_at: string;
}

export interface PlatformMeeting extends MeetingRequest {
  updated_at: string | null;
  company: { id: string; name: string; whatsapp: string | null; phone: string | null };
  user: { id: string; name: string | null; email: string | null; phone: string | null };
}

export interface MeetingCounts {
  new: number;
  confirmed: number;
  done: number;
  cancelled: number;
  total: number;
}

export const MEETING_STATUS: Record<MeetingStatus, { label: string; tone: 'critical' | 'warning' | 'good' | 'muted' | 'brand' }> = {
  new: { label: 'بانتظار التأكيد', tone: 'warning' },
  confirmed: { label: 'مؤكَّد', tone: 'brand' },
  done: { label: 'تم الاجتماع', tone: 'good' },
  cancelled: { label: 'أُلغي', tone: 'muted' },
};

export const isOpen = (m: MeetingRequest) => m.status === 'new' || m.status === 'confirmed';

/** «10:30 ص» from «10:30». */
export function timeLabel(t: string): string {
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return t;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}

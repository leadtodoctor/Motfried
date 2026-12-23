import { longDate } from '../components/ui/DatePicker';
import { formatDateTime } from './complaints';
import { eventText, type LeadEvent } from './leads';
import { outcomeLabel, type Terms } from './terms';

/** GET /api/leads/:id/activity?full=1 item: the timeline plus the phones' calls, the WhatsApp and the client's own contact. */
export interface StoryEvent extends Omit<LeadEvent, 'kind'> {
  kind: LeadEvent['kind'] | 'plan_followup' | 'phone_call' | 'whatsapp' | 'written_contact';
  note?: string | null;
  /** plan_followup: the day of the next call. */
  next_on?: string | null;
  /** booking: what became of it. */
  status?: string;
  direction?: string;
  duration?: number;
  via?: string | null;
  /** An event of the person's other registration (v1, v2…). */
  version?: number;
}

export interface StoryNote { at: string | null; by: string | null; text: string; about: string | null }

const VIA: Record<string, string> = { whatsapp: 'رد العميل على واتساب', callback: 'اتصل بنا العميل', called_in: 'اتصل بنا العميل وأُضيف من مكالمته', second_number: 'أعطانا العميل رقمًا آخر' };

/** 75 → «1 د 15 ث». */
export function callLength(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return [m ? `${m} د` : '', s || !m ? `${s} ث` : ''].filter(Boolean).join(' ');
}

function phoneCallText(e: StoryEvent): string {
  const talked = (e.duration ?? 0) > 0;
  if (e.direction === 'outbound') return talked ? `اتصال بالعميل (${callLength(e.duration!)})` : 'اتصال بالعميل دون رد';
  if (e.direction === 'inbound' && talked) return `اتصل العميل ورُدّ عليه (${callLength(e.duration!)})`;
  return 'اتصل العميل ولم يُرد عليه';
}

/** One line of the story, without who did it (shown beside it) or its note (shown with the notes). */
export function storyText(e: StoryEvent, t: Terms): string {
  const old = e.version ? `v${e.version}: ` : '';
  switch (e.kind) {
    case 'phone_call': return phoneCallText(e);
    case 'whatsapp': return 'أُرسلت رسالة واتساب';
    case 'written_contact': return VIA[e.via ?? ''] ?? 'تواصل معنا العميل';
    case 'plan_followup': return e.label ?? e.outcome ?? '';
    case 'booking': return `${old}${t.booking} يوم ${formatDateTime(e.scheduled_for)}${e.status === 'cancelled' ? ' (أُلغي)' : e.status && e.status !== 'scheduled' ? ` (${outcomeLabel(e.status, t)})` : ''}`;
    case 'reminder': return `متابعة يوم ${formatDateTime(e.remind_at)}${e.reason ? `: ${e.reason}` : ''}`;
    case 'call_result':
      if (e.call_kind === 'reminder') return `${old}تذكير بالموعد: ${e.label || outcomeLabel(e.outcome, t)}`;
  }
  return old + eventText({ ...e, kind: e.kind, by: null } as LeadEvent, t);
}

/** The next call's day under a follow-up call, or null. */
export const nextCall = (e: StoryEvent) => (e.next_on ? longDate(e.next_on, false) || e.next_on : null);

/**
 * A client's story in three parts, nothing said twice: the follow-up calls (the plan's and the appointment reminders), the
 * notes written on the client wherever they were written, and the rest of the history. Newest first, as the API sends it.
 */
export function splitStory(events: StoryEvent[], leadNote: string | null, t: Terms): { calls: StoryEvent[]; notes: StoryNote[]; log: StoryEvent[] } {
  const isPlanNote = (e: StoryEvent) => e.kind === 'plan_followup' && e.outcome === 'note';
  const isCall = (e: StoryEvent) => (e.kind === 'plan_followup' && !isPlanNote(e)) || (e.kind === 'call_result' && e.call_kind === 'reminder');
  const calls = events.filter(isCall);
  const notes: StoryNote[] = events
    .filter((e) => !isCall(e) && e.note)
    .map((e) => ({ at: e.at, by: e.by ?? null, text: e.note!, about: isPlanNote(e) ? null : e.kind === 'booking' ? t.booking : e.kind === 'phone_call' ? 'مكالمة' : null }));
  if (leadNote?.trim()) notes.unshift({ at: null, by: null, text: leadNote.trim(), about: null });
  return { calls, notes, log: events.filter((e) => !isCall(e) && !isPlanNote(e)) };
}

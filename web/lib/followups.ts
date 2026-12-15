/**
 * المتابعات (the original's التذكيرات board) on /api/followups: the four lists the rep's app shows, for every rep in
 * reach, with what each tab means, what a transfer moves, and what an empty tab says - in the company's words.
 */
import { matchesQuery } from './search';
import { withAl, withoutAl, type Terms } from './terms';

export const FOLLOWUP_KINDS = ['scheduled', 'bookings', 'untouched', 'second_day'] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];

/** GET /api/followups item. `id` is the row's own id: a reminder, a booking, or the lead itself. Times are Cairo wall time. */
export interface FollowupItem {
  id: number;
  lead_id: number;
  lead_name: string;
  lead_phone: string;
  alt_name: string | null;
  alt_phone: string | null;
  notes: string | null;
  status: string;
  doctor_name: string;
  service_name: string | null;
  rep_id: string;
  rep_name: string;
  at: string | null;
  // scheduled
  reason?: string | null;
  case_name?: string | null;
  overdue?: boolean;
  // bookings
  booking_notes?: string | null;
  reminder_call_at?: string | null;
  reminder_outcome?: string | null;
  reminder_message_at?: string | null;
  no_answer_count?: number;
  reminder_due_at?: string | null;
  reminder_late?: boolean;
  visit_passed?: boolean;
  // untouched / second_day
  next_action?: string | null;
}

export interface FollowupTab {
  kind: FollowupKind;
  label: string;
  /** Only appointments take a date range; the other two are states ("who is waiting right now"). */
  dated: boolean;
}

export function followupTabs(t: Terms): FollowupTab[] {
  return [
    { kind: 'scheduled', label: t.status_follow_up, dated: true },
    { kind: 'bookings', label: t.bookings, dated: true },
    { kind: 'untouched', label: 'لم يتصل بها أحد', dated: false },
    { kind: 'second_day', label: `${t.status_no_answer} أمس`, dated: false },
  ];
}

export function followupQuery(kind: FollowupKind, f: { from: string; to: string; owner: string }, dated: boolean): string {
  const p = new URLSearchParams({ kind });
  if (dated && f.from) p.set('from', f.from);
  if (dated && f.to) p.set('to', f.to);
  if (f.owner) p.set('owner', f.owner);
  return `?${p}`;
}

/** Why the system set a call itself (the next-day calls); null for a rep's own promise. */
export function reasonLabel(reason: string | null | undefined, t: Terms): string {
  if (reason === 'no_show') return (t.attended === 'اتكشف' || t.attended === 'تم الكشف') ? 'لم يحضر الكشف، تواصل معه واحجز موعدًا جديدًا' : `لم يحضر ${withAl(t.booking)}، تواصل معه واحجز موعدًا جديدًا`;
  if (reason === 'unconfirmed') return `حجز ولم يؤكد، اتصل به لتأكيد الموعد`;
  return reason ? reason : 'وعد الموظف';
}

/** What a tab is, in a sentence, including the part the admin cannot see. */
export function tabNote(kind: FollowupKind, items: FollowupItem[], t: Terms): string {
  const n = items.length;
  if (kind === 'scheduled') {
    const late = items.filter((i) => i.overdue).length;
    return `${n} متابعة في المدة المختارة${late ? ` — ${late} فات موعدها و${withAl(t.client)} بانتظار الاتصال` : ''}. تحويل المتابعة ينقل ${withAl(t.client)} نفسه معها.`;
  }
  if (kind === 'bookings') {
    const done = items.filter((i) => i.reminder_call_at && i.reminder_outcome !== 'reminder_no_answer').length;
    return `${n} ${t.booking} في المدة المختارة${done ? ` (${done} تمّ تذكيرهم)` : ''}. التحويل ينقل مكالمة التذكير فقط، ويبقى ${withAl(t.client)} مع صاحبه.`;
  }
  if (kind === 'untouched') {
    return `${n} ${t.client} استلمهم ${withAl(t.reps)} قبل اليوم ولم يتصل بهم أحد بعد. هذه حالة وليست موعدًا — لذلك لا يوجد فلتر تاريخ هنا. التحويل ينقل ${withAl(t.client)} نفسه.`;
  }
  return `${n} ${t.client} سُحبوا آخر يوم عمل ولم يردّوا، ولهم مكالمات اليوم. هذه حالة لا موعد، لذا لا يوجد فلتر تاريخ. التحويل ينقل ${withAl(t.client)} نفسه.`;
}

/** What a transfer of this tab moves, said before it is confirmed. */
export function transferNote(kind: FollowupKind, to: string, t: Terms): string {
  if (kind === 'scheduled') {
    return `المتابعة و${withAl(t.client)} نفسه سيُنقلان إلى ${to}: فمن لا يتولى ${withAl(t.client)} لن يتمكن من تسجيل نتيجة المكالمة. وأي متابعات أخرى على نفس ${withAl(t.client)} ستُنقل أيضًا.`;
  }
  if (kind === 'bookings') {
    return `مكالمة التذكير فقط هي التي ستُنقل إلى ${to}. ${withAl(t.client)} سيبقى مع صاحبه — التوزيع الشهري يُقاس عليه، فلا يُنقل بسبب غياب يوم واحد. أي ${t.booking} أُنشئت مكالمة التذكير الخاص به سيبقى كما هو.`;
  }
  return `${withAl(t.client)} نفسه سيُنقل إلى ${to}. سيختفي يومًا من "لم يتصل بها أحد" و"لم يرد أمس" لأن المتابعة تبدأ من جديد عند ${withAl(t.rep)} الجديد، دون ضياع أي بيانات.`;
}

export function emptyText(kind: FollowupKind, t: Terms): [string, string] {
  switch (kind) {
    case 'scheduled':
      return ['لا يوجد متابعات في هذه المدة', `لا أحد من ${withAl(t.reps)} وعد ${t.client} بمكالمة في التواريخ المختارة. غيّر المدة أو ${withAl(t.rep)} لعرض أيام أخرى.`];
    case 'bookings':
      return [`لا يوجد ${withoutAl(t.bookings)} في هذه المدة`, `لا توجد مواعيد في هذه المدة. غيّر المدة أو ${withAl(t.rep)}.`];
    case 'untouched':
      return [`لا يوجد ${withoutAl(t.clients)} متروكًا`, `كل ما استلمه ${withAl(t.reps)} قبل اليوم تم التواصل معه. لا يوجد ما ينتظر هنا.`];
    default:
      return ['لا يوجد من لم يرد أمس', 'كل من أُخذ في آخر يوم عمل ردّ أو أُغلق. لا يوجد ما ينتظر هنا.'];
  }
}

export const itemMatches = (it: FollowupItem, q: string) =>
  matchesQuery(q, [it.lead_name, it.case_name, it.doctor_name, it.service_name, it.rep_name, it.notes, it.alt_name], [it.lead_phone, it.alt_phone]);

/** المتابعات المتأخرة's filters: rep, unit or campaign, reason (the rep's promise or a next-day call), and the call's days. */
export interface OverdueFilters {
  owner: string;
  doctor_id: string;
  campaign_id: string;
  reason: '' | 'promise' | 'no_show' | 'unconfirmed';
  from: string;
  to: string;
}
export const EMPTY_OVERDUE_FILTERS: OverdueFilters = { owner: '', doctor_id: '', campaign_id: '', reason: '', from: '', to: '' };

/** GET /api/followups/overdue: one page of passed calls, how many match in all, and the reps who hold any (stopped staff left out). */
export interface OverduePage {
  items: FollowupItem[];
  total: number;
  page: number;
  pages: number;
  limit: number;
  reps: { id: string; name: string }[];
}

/** The filters, search words, page and page size as a query string; blanks, page 1 and the default size are left out. */
export function overdueQuery(f: OverdueFilters, extra: { q?: string; page?: number; limit?: number } = {}): string {
  const p = new URLSearchParams();
  for (const k of ['owner', 'doctor_id', 'campaign_id', 'reason', 'from', 'to'] as const) if (f[k]) p.set(k, f[k]);
  if (extra.q?.trim()) p.set('q', extra.q.trim());
  if (extra.page && extra.page > 1) p.set('page', String(extra.page));
  if (extra.limit && extra.limit !== 50) p.set('limit', String(extra.limit));
  const s = p.toString();
  return s ? `?${s}` : '';
}

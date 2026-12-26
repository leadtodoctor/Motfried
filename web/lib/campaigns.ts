/** Shapes of /api/campaigns (the campaign wizard) and its public results page. */

import { withAl, type Terms } from './terms';

export interface CampaignRow {
  id: number;
  name: string;
  serviceId: number | null;
  serviceName: string | null;
  createdAt: string | null;
  doctorId: number | null;
  doctorName: string | null;
  allDoctors: boolean;
  doctorCount: number;
  leads: number;
  sheets: number;
  /** Marked active or inactive by hand on the campaigns page. */
  active: boolean;
  portal: 'none' | 'on' | 'off';
  /** The registration link (/f/:slug), once made. */
  form?: { url: string; enabled: boolean } | null;
  /** The general leads (no campaign of their own): managed from the upload page only. */
  isGeneral?: boolean;
}

/** الحملات page's tabs, each with its count under the same search and doctor. */
export const CAMPAIGN_TABS = ['all', 'active', 'inactive', 'noSheet', 'noForm'] as const;
export type CampaignTab = (typeof CAMPAIGN_TABS)[number];

/** GET /api/campaigns/browse: one page of campaigns, how many match the tab, the pages, and every tab's count. */
export interface CampaignsPage {
  items: CampaignRow[];
  total: number;
  page: number;
  pages: number;
  limit: number;
  counts: Record<CampaignTab, number>;
}

/** The page's default size: 50 campaigns a page. */
export const CAMPAIGN_PAGE_SIZE = 50;

/** The search words, doctor, tab, page and size as a query string; blanks, «all», page 1 and the default size are left out. */
export function campaignsQuery(f: { q?: string; doctor?: string; tab?: CampaignTab; page?: number; limit?: number }): string {
  const p = new URLSearchParams();
  if (f.q?.trim()) p.set('q', f.q.trim());
  if (f.doctor) p.set('doctor_id', f.doctor);
  if (f.tab && f.tab !== 'all') p.set('tab', f.tab);
  if (f.page && f.page > 1) p.set('page', String(f.page));
  if (f.limit && f.limit !== CAMPAIGN_PAGE_SIZE) p.set('limit', String(f.limit));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** What the upload page says when the service picked is not the campaign's own; null when they agree or the campaign has none. */
export function uploadServiceWarning(campaign: Pick<CampaignRow, 'serviceId' | 'serviceName'> | undefined, picked: { id: number; name: string } | undefined): string | null {
  if (!campaign?.serviceId || Number(picked?.id) === campaign.serviceId) return null;
  const own = `«${campaign.serviceName ?? ''}»`;
  if (!picked) return `خدمة هذه الحملة هي ${own}، وسيُسجَّل العملاء بها ما لم تختر خدمة أخرى.`;
  return `تنبيه: خدمة هذه الحملة هي ${own}، وقد اخترت «${picked.name}». سيُسجَّل عملاء هذا الشيت بخدمة «${picked.name}» لا بخدمة الحملة.`;
}

export interface CampaignMessageDraft { id?: number; title: string; body: string }

export interface CampaignPortalInfo { slug: string; url: string; enabled: boolean; lastSeenAt: string | null; updatedAt: string | null }

export interface CampaignForm { slug: string; url: string; enabled: boolean }

export interface CampaignDetail {
  id: number;
  name: string;
  createdAt: string | null;
  service: { id: number; name: string } | null;
  allDoctors: boolean;
  doctorIds: number[];
  /** The campaign's own working hours for bookings ('HH:mm'); null = each doctor's. */
  workStart?: string | null;
  workEnd?: string | null;
  messages: CampaignMessageDraft[];
  /** A doctor's own messages for this campaign (instead of the general ones above). */
  doctorMessages?: { doctorId: number; messages: CampaignMessageDraft[] }[];
  /** The campaign's public registration link (/f/:slug), once made. */
  form?: CampaignForm | null;
  setters: string[];
  portal: CampaignPortalInfo | null;
  placeholders: string[];
}

export interface CampaignSetter { id: string; name: string; phone: string | null; linked: boolean; full: boolean }

export interface CampaignSheet {
  /** The service its new leads take; null = the campaign's. */
  serviceId: number | null;
  id: number; label: string; sheetUrl: string; intervalMinutes: number; enabled: boolean; lastPolledAt: string | null; lastStatus: 'ok' | 'error' | null;
  lastMessage: string | null; lastAdded: number; totalAdded: number;
}

export interface CampaignStats {
  /** Set on a doctor's own link: the page shows that doctor's results. */
  doctor: { name: string } | null;
  campaignTotals: { leads: number; booked: number } | null;
  /** The company's own statuses, with how many leads ended their last call on each. */
  statuses: { id: number; label: string; kind: string; color: string | null; count: number }[];
  campaign: { name: string; service: string | null; firstDay: string };
  period: { from: string; to: string };
  totals: { leads: number; called: number; reached: number; booked: number; attended: number; noShow: number; cancelled: number; plans: number; waiting: number; unreachable: number; notInterested: number; won: number };
  rates: { reached: number; booked: number; attended: number; plans: number; won: number };
  series: { day: string; leads: number; booked: number; attended: number }[];
  doctors: { name: string; booked: number; attended: number }[];
  generatedAt: string;
  /** The company's words; a server from before this field sends none. */
  terms?: unknown;
}

/** `password` is null on a link made before passwords were kept: it cannot be shown until a new one is set. */
export interface CampaignDoctorLink { doctorId: number; name: string; link: { url: string; enabled: boolean; lastSeenAt: string | null; password: string | null } | null }

export interface LeadStatus { id: number | null; label: string; kind: string; color: string | null; active: boolean; sortOrder?: number }
export interface StatusKindInfo { key: string; label: string; help: string }

/** What each {{placeholder}} stands for, shown on the chips the wizard inserts (in the clinic's words: see placeholderLabel). */
export const PLACEHOLDER_LABELS: Record<string, string> = {
  lead_name: 'اسم العميل',
  case_name: 'اسم الحالة',
  lead_phone: 'رقم العميل',
  lead_whatsapp: 'واتساب العميل',
  lead_phone_intl: 'الرقم الدولي',
  doctor_name: 'اسم الطبيب',
  rep_name: 'اسم الموظف',
  service_name: 'الخدمة',
  scheduled_date: 'تاريخ الموعد',
  scheduled_time: 'ساعة الموعد',
  scheduled_weekday: 'يوم الموعد',
  contacted_date: 'تاريخ التواصل',
  contacted_time: 'ساعة التواصل',
  booking_notes: 'ملاحظات الحجز',
  campaign_name: 'اسم الحملة',
};

/**
 * Ready WhatsApp messages every campaign starts with (Modern Standard Arabic, industry-neutral wording). The person
 * edits or deletes them before saving, and can bring them back from «انسخ الرسائل من…».
 */
export const READY_MESSAGES: CampaignMessageDraft[] = [
  {
    title: 'تأكيد الحجز',
    body: 'مرحبًا {{lead_name}} 👋\nيسعدنا تأكيد حجزك مع {{doctor_name}} لـ{{service_name}}.\n📅 اليوم: {{scheduled_weekday}} {{scheduled_date}}\n⏰ الساعة: {{scheduled_time}}\nنرجو الحضور قبل الموعد بعشر دقائق، ولتعديل الموعد أو إلغائه يكفي الرد على هذه الرسالة.\nمع تحيات {{rep_name}}',
  },
  {
    title: 'تذكير بالموعد',
    body: 'مرحبًا {{lead_name}}،\nنذكّرك بموعدك مع {{doctor_name}} يوم {{scheduled_weekday}} {{scheduled_date}} الساعة {{scheduled_time}}.\nيُرجى تأكيد الحضور بالرد على هذه الرسالة. نحن في انتظارك 🌟',
  },
  {
    title: 'لم يرد على المكالمة',
    body: 'مرحبًا {{lead_name}} 👋\nحاولنا الاتصال بك بخصوص استفسارك عن {{service_name}}، ولم نتمكن من الوصول إليك.\nأخبرنا بالوقت المناسب لك، وسنتواصل معك فورًا.',
  },
  {
    title: 'لم يحضر الموعد',
    body: 'مرحبًا {{lead_name}}،\nلاحظنا أنك لم تتمكن من الحضور إلى موعدك مع {{doctor_name}}، ونتمنى أن تكون بخير.\nهل تودّ أن نحدد لك موعدًا جديدًا يناسبك؟',
  },
  {
    title: 'شكر بعد الزيارة',
    body: 'مرحبًا {{lead_name}}،\nشكرًا لزيارتك {{doctor_name}}. نتمنى أن تكون تجربتك معنا مريحة.\nإن كان لديك أي سؤال عن الخطوات التالية، فنحن هنا لمساعدتك في أي وقت.',
  },
];

/** A readable random password for the results link (no look-alike letters). */
export function randomPassword(length = 10): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** A guess of which column holds what, from the header names (Arabic and English). */
export function guessColumns(headers: string[]): { phone?: string; name?: string; whatsapp?: string } {
  const find = (re: RegExp, not?: string) => headers.find((h) => re.test(h.toLowerCase()) && h !== not);
  const whatsapp = find(/whats|واتس|واتساب/);
  const phone = find(/phone|mobile|tel|رقم|موبايل|تليفون|هاتف|جوال/, whatsapp);
  const name = find(/name|اسم|الاسم/);
  return { phone, name, whatsapp };
}

/** A placeholder chip's label in the company's own words: doctor_name → «اسم المشروع» for a projects company. */
export function placeholderLabel(key: string, t: Terms): string {
  if (key === 'doctor_name') return `اسم ${withAl(t.unit)}`;
  return PLACEHOLDER_LABELS[key] ?? key;
}

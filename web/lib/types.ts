/** The API's shapes for the pages built so far (saas-crm/backend: features/clinics, modules/services, company-memberships). */

export interface Campaign {
  id: number;
  doctor_id: number;
  name: string;
  /** This campaign's own working hours ('HH:mm'); null = the doctor's. */
  work_start?: string | null;
  work_end?: string | null;
  created_at: string;
}

/** GET /api/doctors (list) and /api/doctors/:id (with campaigns). */
export interface Doctor {
  id: number;
  name: string;
  city: string | null;
  specialty?: string | null;
  experience?: string | null;
  bio?: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  maps_url?: string | null;
  hours?: string | null;
  /** Working hours ('HH:mm'): the app's booking time reel lists 10-minute slots between them. */
  work_start?: string | null;
  work_end?: string | null;
  facebook_url?: string | null;
  instagram_url?: string | null;
  notes?: string | null;
  slug: string | null;
  active: boolean;
  campaigns_count?: number;
  campaigns?: Campaign[];
  created_at?: string;
  /** GET /doctors: the first Cairo day the doctor has anything in the system ('YYYY-MM-DD'); date pickers start there. */
  since?: string | null;
}

/** GET /api/services */
export interface Service {
  id: number;
  name: string;
  active: boolean;
}

export type UserStatus = 'pending' | 'active' | 'inactive' | 'suspended';

/** GET /api/company-memberships: one per account in the company, with the account itself. */
export interface Membership {
  id: string;
  user_id: string;
  role: string;
  unrestricted: boolean;
  status: 'active' | 'inactive' | 'suspended';
  /** «آخر ظهور»: the member's last signed-in request, from the app or the website. */
  last_seen_at?: string | null;
  last_seen_via?: 'app' | 'web' | null;
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    whatsapp_phone?: string | null;
    status: UserStatus;
    /** The phone a Setter's app account is tied to (one phone per account), and since when. */
    mobile_device_id?: string | null;
    mobile_device_name?: string | null;
    mobile_device_bound_at?: string | null;
  } | null;
}

/** GET /api/industries: one industry template. */
export interface IndustryTemplate {
  key: string;
  label: string;
  terms: import('./terms').Terms;
  features: import('./terms').Features;
}

/** GET / PATCH /api/company-profile: what the company shows, and the owner's own overrides on top of its template. */
export interface CompanyProfileDetails {
  id: string;
  name: string;
  logo_url: string | null;
  industry: string;
  industry_label: string;
  terms: import('./terms').Terms;
  features: import('./terms').Features;
  overrides: { terms: Partial<import('./terms').Terms>; features: Partial<import('./terms').Features> };
  /** Page id → Material Symbol the company picked for its menu (only the pages it changed). */
  nav_icons?: Record<string, string>;
}

/** «آخر ظهور» in words: «الآن», «منذ 12 دقيقة», «منذ 3 ساعات», «أمس 9:40 م», or a date. */
export function lastSeenText(at: string | null | undefined, now: Date = new Date()): string {
  if (!at) return 'لم يظهر بعد';
  const t = new Date(at);
  if (Number.isNaN(t.getTime())) return '—';
  const min = Math.floor((now.getTime() - t.getTime()) / 60000);
  if (min < 2) return 'الآن';
  if (min < 60) return min === 2 ? 'منذ دقيقتين' : `منذ ${min} ${min <= 10 ? 'دقائق' : 'دقيقة'}`;
  const h = Math.floor(min / 60);
  if (h < 24) return h === 1 ? 'منذ ساعة' : h === 2 ? 'منذ ساعتين' : `منذ ${h} ${h <= 10 ? 'ساعات' : 'ساعة'}`;
  const d = Math.floor(h / 24);
  if (d === 1) return `أمس ${t.toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' })}`;
  if (d < 7) return d === 2 ? 'منذ يومين' : `منذ ${d} أيام`;
  return t.toLocaleDateString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' });
}

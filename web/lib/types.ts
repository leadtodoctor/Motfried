/** The API's shapes for the pages built so far (saas-crm/backend: features/clinics, modules/services, company-memberships). */

export interface Campaign {
  id: number;
  doctor_id: number;
  name: string;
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
  facebook_url?: string | null;
  instagram_url?: string | null;
  notes?: string | null;
  slug: string | null;
  active: boolean;
  campaigns_count?: number;
  campaigns?: Campaign[];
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

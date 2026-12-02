/**
 * The public face of متفرّد to search engines: the canonical address, the name in every spelling people type, and the
 * descriptions shared by the root layout, the homepage, the sitemap and the structured data.
 */
export const SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://motafaredcrm.com').replace(/\/+$/, '');
export const SITE_NAME = 'متفرّد';
export const SITE_TITLE = 'متفرّد CRM | نظام إدارة العملاء المحتملين ومراكز الاتصال';
export const SITE_DESCRIPTION =
  'متفرّد (Motfried) نظام CRM عربي لإدارة العملاء المحتملين وفرق المكالمات: اجمع عملاء حملاتك من Google Sheets، ووزّعهم على فريق الاتصال، وتابع كل مكالمة وتسجيلها ونتيجتها من لوحة واحدة. جرّبه مجانًا 7 أيام.';
/** How people search for it: the Arabic name with and without the shadda, the Latin spellings, and the category. */
export const NAME_VARIANTS = ['متفرد', 'متفرّد CRM', 'متفرد سي ار ام', 'متفريد', 'Motfried', 'Motfrad', 'Motafared', 'Motafared CRM', 'Motfried CRM'];
export const KEYWORDS = [
  ...NAME_VARIANTS,
  'CRM',
  'نظام CRM',
  'سيستم CRM',
  'برنامج CRM عربي',
  'نظام إدارة العملاء',
  'إدارة العملاء المحتملين',
  'برنامج كول سنتر',
  'نظام مراكز الاتصال',
  'تسجيل المكالمات',
  'CRM للعيادات',
  'CRM مصر',
];

import { withAl, type Terms } from './terms';

/**
 * The «مثال: …» hints in form fields, in the company's own field: a sales company is not shown «حملة زراعة الأسنان».
 * Industry keys match backend industry/industries.ts; an unknown one gets the neutral examples of «مجال آخر».
 */
export interface Examples {
  campaignName: string;
  unitName: string;
  statusLabel: string;
  /** What the unit offers, typed in its «التخصص» field. */
  specialty: string;
}

const EXAMPLES: Record<string, Examples> = {
  clinic: { campaignName: 'حملة زراعة الأسنان - نوفمبر', unitName: 'د. زياد كمال', statusLabel: 'كمّل الخطة', specialty: 'زراعة الشعر' },
  kitchens: { campaignName: 'حملة مطابخ الألوميتال - نوفمبر', unitName: 'فرع مدينة نصر', statusLabel: 'استلم عرض السعر', specialty: 'مطابخ ودواليب' },
  real_estate: { campaignName: 'حملة شقق التجمع الخامس - نوفمبر', unitName: 'كمبوند النخيل', statusLabel: 'وقّع العقد', specialty: 'وحدات سكنية في التجمع' },
  sales: { campaignName: 'حملة باقة الشركات - نوفمبر', unitName: 'مشروع التسويق الرقمي', statusLabel: 'استلم العرض', specialty: 'حلول التسويق للشركات' },
  general: { campaignName: 'حملة عروض الشتاء - نوفمبر', unitName: 'قسم المبيعات', statusLabel: 'طلب عرض سعر', specialty: 'خدمة العملاء' },
};

export const examplesFor = (industry: string | null | undefined): Examples => EXAMPLES[industry ?? ''] ?? EXAMPLES.general;

/** «عنوان الرسالة (مثال: تأكيد الحجز)», with the company's word for a booking (تأكيد الموعد، تأكيد المعاينة). */
export const messageTitleHint = (t: Terms) => `عنوان الرسالة (مثال: تأكيد ${withAl(t.booking)})`;

/** The sample WhatsApp text in an empty message box; a clinic keeps the original's sentence with {{doctor_name}}. */
export const messageBodyHint = (t: Terms, industry: string | null | undefined, withUnit = true) =>
  industry === 'clinic' || !industry
    ? `السلام عليكم يا {{case_name}}\nتم تأكيد حجز حضرتك${withUnit ? ' مع {{doctor_name}}' : ''}…`
    : `السلام عليكم يا {{lead_name}}\nتم تأكيد ${t.booking} حضرتك يوم {{scheduled_date}}…`;

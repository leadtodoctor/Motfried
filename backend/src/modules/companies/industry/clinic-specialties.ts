/**
 * The clinic types a company can pick when it signs up as "عيادات ومراكز طبية" (source: code_artifact.md).
 * Stored on the company as `specialty` (the key). The web form keeps the same list in web/lib/specialties.ts.
 */
export const CLINIC_SPECIALTIES = [
  { key: 'dentistry', label: 'عيادة الأسنان' },
  { key: 'internal_medicine', label: 'عيادة الباطنة العامة والجهاز الهضمي' },
  { key: 'pediatrics', label: 'عيادة الأطفال وحديثي الولادة' },
  { key: 'obgyn', label: 'عيادة النساء والتوليد' },
  { key: 'dermatology', label: 'عيادة الجلدية والتجميل والليزر' },
  { key: 'ent', label: 'عيادة الأنف والأذن والحنجرة' },
  { key: 'ophthalmology', label: 'عيادة العيون والليزك' },
  { key: 'orthopedics', label: 'عيادة العظام والعمود الفقري' },
  { key: 'physiotherapy', label: 'عيادة العلاج الطبيعي والتأهيل' },
  { key: 'cardiology', label: 'عيادة القلب والأوعية الدموية' },
  { key: 'neurology', label: 'عيادة المخ والأعصاب' },
  { key: 'urology', label: 'عيادة المسالك البولية وأمراض الذكورة' },
  { key: 'pulmonology', label: 'عيادة الأمراض الصدرية والحساسية' },
  { key: 'endocrinology', label: 'عيادة الغدد الصماء والسكر' },
  { key: 'general_surgery', label: 'عيادة الجراحة العامة والمناظير' },
  { key: 'plastic_surgery', label: 'عيادة جراحة التجميل والحروق' },
  { key: 'vascular_surgery', label: 'عيادة جراحة الأوعية الدموية' },
  { key: 'psychiatry', label: 'عيادة الطب النفسي وعلاج الإدمان' },
  { key: 'nutrition', label: 'عيادة التغذية العلاجية والنحافة' },
  { key: 'rheumatology', label: 'عيادة الروماتيزم والمناعة' },
  { key: 'oncology', label: 'عيادة الأورام' },
  { key: 'hematology', label: 'عيادة أمراض الدم' },
  { key: 'audiology', label: 'عيادة السمعيات والتخاطب' },
  { key: 'pain_management', label: 'عيادة علاج الألم' },
] as const;

export const CLINIC_SPECIALTY_KEYS: string[] = CLINIC_SPECIALTIES.map((s) => s.key);
export const INDUSTRY_LABEL_MAX_LENGTH = 100;

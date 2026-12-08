/**
 * Every address the system makes from a name (a company, a campaign, a doctor, a clinic) is English: lower-case Latin
 * letters, digits and single dashes. An Arabic name is translated, not percent-encoded: «حملة تقويم الأسنان» becomes
 * «orthodontics-campaign» and «د. أحمد طه» becomes «dr-ahmed-taha».
 *
 * Two ways, the better first:
 *  - with ANTHROPIC_API_KEY set, Claude translates the name (the same key the doctor report's summary uses);
 *  - otherwise, or when that call fails, a dictionary of the words that turn up in clinic and campaign names, and for
 *    anything else (people's names, mostly) the Latin spelling Egyptians use, letter by letter as a last resort.
 * The admin can always rewrite the result.
 */
import { ARABIC_TO_LATIN, KNOWN_NAMES } from './public-slug';

export const ENGLISH_SLUG_MAX = 60;

/** An address part the system accepts: a-z, 0-9 and single dashes inside. */
export const isEnglishSlug = (s: unknown): boolean => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

/** The spelling used to look a word up: no diacritics or tatweel, one alef, ى as ي, ة as ه. */
const fold = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');

/** Arabic words and phrases as they appear in clinic and campaign names, with the English a link should carry. */
const TERMS: Record<string, string> = {
  // campaigns and offers
  'حمله': 'campaign', 'حملات': 'campaigns', 'عرض': 'offer', 'عروض': 'offers', 'خصم': 'discount', 'خصومات': 'discounts',
  'تخفيض': 'discount', 'تخفيضات': 'sale', 'مجاني': 'free', 'مجانا': 'free', 'مجانيه': 'free', 'كشف': 'checkup',
  'كشف مجاني': 'free-checkup', 'استشاره': 'consultation', 'استشارات': 'consultations', 'جلسه': 'session', 'جلسات': 'sessions',
  'باقه': 'package', 'باقات': 'packages', 'حجز': 'booking', 'احجز': 'book', 'سجل': 'register', 'تسجيل': 'registration',
  'تقسيط': 'installments', 'قسط': 'installments', 'اقساط': 'installments', 'خاص': 'special', 'خاصه': 'special', 'جديد': 'new', 'جديده': 'new', 'الجديد': 'new', 'اعلان': 'ad', 'اعلانات': 'ads',
  'فيسبوك': 'facebook', 'فيس بوك': 'facebook', 'انستجرام': 'instagram', 'تيك توك': 'tiktok', 'جوجل': 'google',
  'واتساب': 'whatsapp', 'واتس': 'whatsapp', 'سناب': 'snapchat', 'ليدز': 'leads', 'عام': 'general', 'عامه': 'general',
  'تجربه': 'test', 'اختبار': 'test', 'نتائج': 'results', 'صفحه': 'page', 'رابط': 'link', 'شهر': 'month', 'اسبوع': 'week',
  'يوم': 'day', 'الاول': 'first', 'الثاني': 'second', 'الثالث': 'third', 'اول': 'first', 'ثاني': 'second', 'ثالث': 'third',
  // seasons and months
  'رمضان': 'ramadan', 'العيد': 'eid', 'عيد': 'eid', 'عيد الفطر': 'eid-al-fitr', 'عيد الاضحي': 'eid-al-adha', 'الصيف': 'summer',
  'صيف': 'summer', 'الشتاء': 'winter', 'شتاء': 'winter', 'الربيع': 'spring', 'الخريف': 'autumn', 'المدارس': 'back-to-school',
  'الجمعه البيضاء': 'white-friday', 'بلاك فرايداي': 'black-friday', 'راس السنه': 'new-year', 'عيد الام': 'mothers-day',
  'عيد الحب': 'valentines', 'يناير': 'january', 'فبراير': 'february', 'مارس': 'march', 'ابريل': 'april', 'مايو': 'may',
  'يونيو': 'june', 'يوليو': 'july', 'اغسطس': 'august', 'سبتمبر': 'september', 'اكتوبر': 'october', 'نوفمبر': 'november',
  'ديسمبر': 'december',
  // places and words for them
  'عياده': 'clinic', 'عيادات': 'clinics', 'مركز': 'center', 'مراكز': 'centers', 'مستشفي': 'hospital', 'مستشفيات': 'hospitals',
  'مجمع': 'complex', 'فرع': 'branch', 'معمل': 'lab', 'معامل': 'labs', 'صيدليه': 'pharmacy', 'طبي': 'medical', 'طبيه': 'medical',
  'القاهره': 'cairo', 'الجيزه': 'giza', 'الاسكندريه': 'alexandria', 'اسكندريه': 'alexandria', 'مدينه نصر': 'nasr-city',
  'المعادي': 'maadi', 'التجمع': 'tagamoa', 'التجمع الخامس': 'fifth-settlement', 'الشيخ زايد': 'sheikh-zayed', 'زايد': 'zayed',
  '6 اكتوبر': '6th-of-october', 'السادس من اكتوبر': '6th-of-october', 'المنصوره': 'mansoura',
  'طنطا': 'tanta', 'الزقازيق': 'zagazig', 'مصر الجديده': 'heliopolis', 'المهندسين': 'mohandessin', 'الدقي': 'dokki',
  'الهرم': 'haram', 'فيصل': 'faisal', 'شبرا': 'shubra', 'حلوان': 'helwan', 'بنها': 'banha', 'اسيوط': 'assiut', 'سوهاج': 'sohag',
  'المنيا': 'minya', 'الفيوم': 'fayoum', 'بني سويف': 'beni-suef', 'بورسعيد': 'port-said', 'السويس': 'suez',
  'الاسماعيليه': 'ismailia', 'دمياط': 'damietta', 'الغردقه': 'hurghada', 'الاقصر': 'luxor', 'اسوان': 'aswan', 'قنا': 'qena',
  'العاشر من رمضان': '10th-of-ramadan', 'الرحاب': 'rehab', 'مدينتي': 'madinaty', 'الشروق': 'shorouk', 'العبور': 'obour',
  'المقطم': 'mokattam', 'الزمالك': 'zamalek', 'وسط البلد': 'downtown', 'كفر الشيخ': 'kafr-el-sheikh', 'المحله': 'mahalla',
  'دمنهور': 'damanhour', 'شبين الكوم': 'shebin-el-kom', 'العاصمه الاداريه': 'new-capital', 'مصر': 'egypt', 'السعوديه': 'saudi',
  'الرياض': 'riyadh', 'جده': 'jeddah', 'الكويت': 'kuwait', 'دبي': 'dubai', 'الامارات': 'uae', 'قطر': 'qatar',
  // dentistry
  'اسنان': 'dental', 'الاسنان': 'dental', 'سنان': 'dental', 'سن': 'tooth', 'ضرس': 'molar', 'طب الاسنان': 'dentistry',
  'تقويم': 'orthodontics', 'تقويم الاسنان': 'orthodontics', 'تقويم شفاف': 'clear-aligners', 'التقويم الشفاف': 'clear-aligners',
  'تبييض': 'whitening', 'تبييض الاسنان': 'teeth-whitening', 'زراعه': 'implants', 'زراعه الاسنان': 'dental-implants',
  'زراعه اسنان': 'dental-implants', 'زرع': 'implants', 'تركيبات': 'prosthetics', 'تركيب': 'prosthetics', 'حشو': 'fillings',
  'حشو عصب': 'root-canal', 'علاج عصب': 'root-canal', 'عصب': 'root-canal', 'خلع': 'extraction', 'تنظيف': 'cleaning',
  'تنظيف الاسنان': 'teeth-cleaning', 'جير': 'scaling', 'ابتسامه': 'smile', 'ابتسامه هوليود': 'hollywood-smile',
  'ابتسامه هوليوود': 'hollywood-smile', 'هوليود سمايل': 'hollywood-smile', 'هوليوود سمايل': 'hollywood-smile',
  'فينير': 'veneers', 'لومينير': 'lumineers', 'عدسات': 'veneers', 'عدسات الاسنان': 'veneers', 'كراون': 'crowns',
  'تيجان': 'crowns', 'طربوش': 'crowns', 'زيركون': 'zirconia', 'اللثه': 'gums', 'لثه': 'gums', 'طقم': 'dentures',
  'اطقم': 'dentures', 'ابتسامه الثه': 'gummy-smile',
  // skin, hair and cosmetic
  'تجميل': 'cosmetic', 'التجميل': 'cosmetic', 'جلديه': 'dermatology', 'الجلديه': 'dermatology', 'جلد': 'skin',
  'بشره': 'skin', 'البشره': 'skin', 'ليزر': 'laser', 'الليزر': 'laser', 'ازاله': 'removal', 'ازاله الشعر': 'hair-removal',
  'شعر': 'hair', 'الشعر': 'hair', 'زراعه الشعر': 'hair-transplant', 'تساقط الشعر': 'hair-loss', 'بوتوكس': 'botox',
  'فيلر': 'filler', 'نضاره': 'glow', 'تقشير': 'peeling', 'حب الشباب': 'acne', 'ندبات': 'scars', 'تفتيح': 'lightening',
  'هيدرافيشل': 'hydrafacial', 'بلازما': 'prp', 'ميزوثيرابي': 'mesotherapy', 'شد': 'lifting', 'شد الوجه': 'facelift',
  'شد البطن': 'tummy-tuck', 'نحت': 'sculpting', 'نحت الجسم': 'body-contouring', 'شفط': 'liposuction',
  'شفط الدهون': 'liposuction', 'دهون': 'fat', 'تجميل الانف': 'rhinoplasty', 'الانف': 'nose', 'تكبير': 'augmentation',
  'تصغير': 'reduction', 'الثدي': 'breast', 'تكميم': 'gastric-sleeve', 'تكميم المعده': 'gastric-sleeve', 'السمنه': 'obesity',
  'سمنه': 'obesity', 'تخسيس': 'weight-loss', 'رشاقه': 'slimming', 'تغذيه': 'nutrition', 'علاج طبيعي': 'physiotherapy',
  'اظافر': 'nails', 'وجه': 'face', 'الوجه': 'face', 'جسم': 'body', 'الجسم': 'body',
  // other specialties
  'عيون': 'eye', 'العيون': 'eye', 'رمد': 'ophthalmology', 'ليزك': 'lasik', 'فيمتو ليزك': 'femto-lasik', 'مياه بيضاء': 'cataract',
  'عظام': 'orthopedics', 'العظام': 'orthopedics', 'مفاصل': 'joints', 'العمود الفقري': 'spine', 'اطفال': 'kids',
  'الاطفال': 'kids', 'طفل': 'kid', 'نساء': 'women', 'نسا': 'gynecology', 'نساء وتوليد': 'obgyn', 'توليد': 'obstetrics',
  'حقن مجهري': 'icsi', 'اطفال انابيب': 'ivf', 'تاخر الانجاب': 'fertility', 'باطنه': 'internal-medicine', 'قلب': 'cardiology',
  'القلب': 'cardiology', 'انف واذن': 'ent', 'انف واذن وحنجره': 'ent', 'مسالك': 'urology', 'مسالك بوليه': 'urology',
  'ذكوره': 'andrology', 'نفسي': 'psychiatry', 'نفسيه': 'psychiatry', 'مخ واعصاب': 'neurology', 'اعصاب': 'neurology',
  'جراحه': 'surgery', 'جراحات': 'surgery', 'اشعه': 'radiology', 'سونار': 'ultrasound', 'تحاليل': 'lab-tests',
  'سكر': 'diabetes', 'ضغط': 'blood-pressure', 'كلي': 'nephrology', 'كبد': 'hepatology', 'جهاز هضمي': 'gastroenterology',
  'مناظير': 'endoscopy', 'اوعيه دمويه': 'vascular', 'دوالي': 'varicose-veins', 'سمع': 'hearing', 'تخاطب': 'speech-therapy',
  'اسنان اطفال': 'pediatric-dentistry', 'طب': 'medicine', 'علاج': 'treatment', 'الم': 'pain', 'صحه': 'health',
  // titles and small words
  'د': 'dr', 'دكتور': 'dr', 'دكتوره': 'dr', 'الدكتور': 'dr', 'الدكتوره': 'dr', 'دكاتره': 'doctors', 'طبيب': 'doctor',
  'استاذ': 'prof', 'ا د': 'prof-dr', 'بروفيسور': 'prof', 'في': 'in', 'مع': 'with', 'من': 'from', 'علي': 'ali', 'و': 'and',
  'مجموعه': 'group', 'شركه': 'company', 'لل': '', 'ال': '',
  // names the public-slug list does not hold
  'طه': 'taha', 'عبد': 'abdel', 'عبدالرحمن': 'abdelrahman', 'عبد الرحمن': 'abdelrahman', 'عبد الله': 'abdallah',
  'عبدالعزيز': 'abdelaziz', 'عبد العزيز': 'abdelaziz', 'عبدالحميد': 'abdelhamid', 'عبد الحميد': 'abdelhamid',
  'عبدالفتاح': 'abdelfattah', 'عبد الفتاح': 'abdelfattah', 'عبدالمنعم': 'abdelmoneim', 'عبد المنعم': 'abdelmoneim',
  'عبدالسلام': 'abdelsalam', 'عبد السلام': 'abdelsalam', 'عبدالعال': 'abdelaal', 'مصطفي': 'mostafa', 'هاني': 'hany',
  'تامر': 'tamer', 'حسام': 'hossam', 'عصام': 'essam', 'ايهاب': 'ehab', 'اسامه': 'osama', 'محسن': 'mohsen', 'منصور': 'mansour',
  'سعيد': 'saeed', 'رضا': 'reda', 'رافت': 'raafat', 'مجدي': 'magdy', 'حمدي': 'hamdy', 'شادي': 'shady', 'فادي': 'fady',
  'بيتر': 'peter', 'مينا': 'mina', 'جورج': 'george', 'مايكل': 'michael', 'ماركو': 'marco', 'بولا': 'paula', 'كيرلس': 'kirollos',
  'عماد': 'emad', 'اشرف': 'ashraf', 'اسلام': 'eslam', 'معتز': 'moataz', 'مؤمن': 'moamen', 'مومن': 'moamen', 'انس': 'anas',
  'نور': 'nour', 'هند': 'hend', 'سلمي': 'salma', 'ندي': 'nada', 'دعاء': 'doaa', 'اسماء': 'asmaa', 'امل': 'amal',
  'نهي': 'noha', 'ريهام': 'reham', 'مروه': 'marwa', 'ساره': 'sara', 'فاطمه': 'fatma', 'هبه': 'heba', 'نسرين': 'nesreen',
  'غاده': 'ghada', 'لمياء': 'lamiaa', 'ولاء': 'walaa', 'الاء': 'alaa', 'علاء': 'alaa', 'مني': 'mona', 'يحيي': 'yehia',
  'زكريا': 'zakaria', 'موسي': 'moussa', 'عيسي': 'eissa', 'مرتضي': 'mortada', 'حمزه': 'hamza', 'اسامة': 'osama',
  'الشفاء': 'elshefaa', 'النور': 'elnour', 'الحياه': 'elhayah', 'الامل': 'elamal', 'الرحمه': 'elrahma', 'السلام': 'elsalam',
  'الطارق': 'eltarek', 'الصفوه': 'elsafwa', 'الاندلس': 'andalus', 'النيل': 'nile', 'الهدي': 'elhoda',
};

/** The English words that name what a phrase is about: Arabic puts them first, English last («حملة تقويم» → orthodontics-campaign). */
const HEADS = new Set(['campaign', 'campaigns', 'offer', 'offers', 'package', 'packages', 'clinic', 'clinics', 'center', 'centers',
  'hospital', 'session', 'sessions', 'consultation', 'checkup', 'discount', 'sale', 'branch', 'lab', 'complex', 'group', 'company', 'page', 'link']);

const DICT = new Map<string, string>();
for (const [k, v] of Object.entries(TERMS)) DICT.set(fold(k), v);
for (const [k, v] of Object.entries(KNOWN_NAMES)) if (!DICT.has(fold(k))) DICT.set(fold(k), v);
const LONGEST = Math.max(...[...DICT.keys()].map((k) => k.split(' ').length));
const LATIN_OF = new Map<string, string>(Object.entries(ARABIC_TO_LATIN).filter(([k]) => k !== 'ى').map(([k, v]) => [fold(k), v]));

const EASTERN_DIGITS = /[٠-٩۰-۹]/g;
const digit = (ch: string) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch) >= 0 ? '٠١٢٣٤٥٦٧٨٩'.indexOf(ch) : '۰۱۲۳۴۵۶۷۸۹'.indexOf(ch));

/** One word not in the dictionary, spelled in Latin letter by letter («الجبالي» → «elgbaly»). */
function spell(word: string): string {
  let w = word;
  let lead = '';
  if (w.startsWith('ال') && w.length > 3) {
    lead = 'el';
    w = w.slice(2);
  }
  const out = [...w].map((ch) => (/[a-z0-9]/i.test(ch) ? ch.toLowerCase() : LATIN_OF.get(ch) ?? '')).join('');
  // a final ي reads as -y in the way Egyptians write names (عفيفي → afify)
  return (lead + out).replace(/yy+/g, 'y');
}

/** Prefixes glued to a word: و (and), ب/بال (with), ل/لل (for), ال (the). Taken off only when what is left is a known word. */
function unglue(word: string): string[] | null {
  if (DICT.has(word)) return [DICT.get(word)!];
  for (const [pre, en] of [['وال', 'and'], ['بال', ''], ['لل', ''], ['و', 'and'], ['ال', ''], ['ب', ''], ['ل', '']] as const) {
    if (word.length > pre.length + 1 && word.startsWith(pre)) {
      const rest = word.slice(pre.length);
      const hit = DICT.get(rest) ?? DICT.get(`ال${rest}`);
      if (hit !== undefined) return [en, hit].filter(Boolean);
    }
  }
  return null;
}

/** One stretch of the name between separators, in English words. */
function segment(text: string): string[] {
  const words = fold(text)
    .replace(EASTERN_DIGITS, digit)
    .replace(/([^\d])\.|\.([^\d])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9؀-ۿ]+/)
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let taken = 0;
    for (let len = Math.min(LONGEST, words.length - i); len >= 2 && !taken; len--) {
      const hit = DICT.get(words.slice(i, i + len).join(' '));
      if (hit !== undefined) {
        if (hit) out.push(hit);
        taken = len;
      }
    }
    if (taken) {
      i += taken;
      continue;
    }
    const w = words[i++];
    if (!ARABIC.test(w)) {
      out.push(w);
      continue;
    }
    // عبد + a name is one name: «عبد الرحمن» → abdelrahman
    if (w === 'عبد' && i < words.length && ARABIC.test(words[i])) {
      const next = words[i++].replace(/^ال/, '');
      out.push(`abdel${DICT.get(next) ?? DICT.get(`ال${next}`) ?? spell(next)}`);
      continue;
    }
    const glued = unglue(w);
    out.push(...(glued ?? [spell(w)]));
  }
  const clean = out.flatMap((x) => x.split('-')).filter(Boolean);
  // «حملة تقويم» → orthodontics-campaign; «عيادة د. أحمد» → dr-ahmed-clinic
  if (clean.length > 1 && HEADS.has(clean[0]) && !HEADS.has(clean[1]) && clean[1] !== 'and') clean.push(clean.shift()!);
  return clean;
}

/** A name as an English address part, from the dictionary and the Latin spelling alone (no network). */
export function localEnglishSlug(name: string, max = ENGLISH_SLUG_MAX): string {
  const words = String(name ?? '')
    .split(/\s[-–—|/،,:+]\s|[|/،,:()[\]+–—]|\s-|-\s/)
    .flatMap(segment)
    .filter((w, i, all) => w !== all[i - 1]);
  return fit(words.join('-'), max);
}

/** Lower-case, single dashes, cut at a dash so no word is left half. */
function fit(s: string, max: number): string {
  let out = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (out.length > max) {
    out = out.slice(0, max + 1);
    out = out.includes('-') ? out.slice(0, out.lastIndexOf('-')) : out.slice(0, max);
  }
  return out.replace(/-+$/g, '');
}

const cache = new Map<string, string>();

/** Claude's translation of the name, or null (no key, slow, or an answer that is not a clean slug). */
async function aiSlug(name: string, max: number): Promise<string | null> {
  const key = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key || process.env.SLUG_AI === 'off') return null;
  const prompt =
    'Turn this name from an Egyptian clinic CRM (a campaign, clinic, doctor or company) into a short English URL slug.\n' +
    'Translate the meaning of ordinary words, and put the English in natural English order ' +
    '(«حملة تقويم الأسنان» → orthodontics-campaign, «عرض تبييض الأسنان - ديسمبر» → teeth-whitening-offer-december). ' +
    'Write people\'s and places\' names the way Egyptians spell them in English («د. أحمد طه» → dr-ahmed-taha, ' +
    '«عيادة الجداوي» → elgedawy-clinic). Keep numbers. Lowercase a-z, 0-9 and single hyphens only, at most 7 words.\n' +
    'Reply with the slug only.\n\nName: ' + name;
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.SLUG_AI_MODEL || 'claude-haiku-4-5-20251001', max_tokens: 40, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    const text = String(body?.content?.find?.((c: any) => c?.type === 'text')?.text ?? '').trim().toLowerCase();
    const slug = fit(text.split(/\s+/)[0] ?? '', max);
    return isEnglishSlug(slug) && slug.length >= 2 ? slug : null;
  } catch {
    return null;
  }
}

/** A name as an English address part: Claude's translation when a key is set, the dictionary otherwise. Never Arabic. */
export async function englishSlug(name: string, max = ENGLISH_SLUG_MAX): Promise<string> {
  const raw = String(name ?? '').trim();
  if (!ARABIC.test(raw)) return localEnglishSlug(raw, max);
  const k = `${max}|${raw}`;
  const known = cache.get(k);
  if (known) return known;
  const slug = (await aiSlug(raw, max)) || localEnglishSlug(raw, max);
  if (cache.size > 2000) cache.clear();
  cache.set(k, slug);
  return slug;
}

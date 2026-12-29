import type { Terms } from '../../modules/companies/industry/industries';
import { foldText } from '../../common/text/arabic-fold';

const al = (w: string) => (w.startsWith('ال') || /\s/.test(w) ? w : `ال${w}`);

interface Page {
  id: string;
  path: string;
  /** The permission the page needs (the menu hides it without one). */
  permission?: string;
  title: (t: Terms) => string;
  body: (t: Terms) => string;
  steps?: (t: Terms) => string[];
  /** Extra words people use for this page. */
  words?: string;
}

/**
 * What «المساعد الذكي» knows about the dashboard's pages, in the company's own words: where each page is, what it is for
 * and, for the common tasks, the steps. Written from the menu (web/lib/nav.ts), the welcome tour and the guided setup.
 */
const PAGES: Page[] = [
  { id: 'overview', path: '/', permission: 'dashboard.view', title: () => 'نظرة عامة', words: 'تقرير ارقام احصائيات داشبورد الرئيسية',
    body: (t) => `الصفحة الرئيسية: ${t.leads} الداخلة لكل ${t.unit} ولكل حملة، و${t.bookings} و${t.visits}، ونتائج المكالمات بنسبها، وما يحتاج إلى تدخّلك اليوم. يمكن تصفيتها بـ${al(t.unit)} أو الحملة أو الموظف أو فترة.` },
  { id: 'leads', path: '/leads', title: (t) => t.clients, words: 'ليدز عملاء بحث حالة رقم',
    body: (t) => `جميع ${t.leads} في الشركة وحالاتها، مع البحث بالاسم أو الرقم والتصفية وعدد كل حالة. افتح أي ${t.lead} لترى تاريخه ومكالماته وتغيّر حالته.` },
  { id: 'worksheet', path: '/worksheet', title: (t) => `متابعة ${t.clients}`, body: () => 'جدول يومي يعرض كل عميل وأوقات الاتصال به ونتيجة كل محاولة.' },
  { id: 'bookings', path: '/bookings', title: (t) => `${t.bookings} والتذكيرات`, words: 'حجز مواعيد تذكير',
    body: (t) => `${t.bookings} مرتبة حسب اليوم، مع نتيجة مكالمة التذكير لكل منها، وتسجيل الحضور.` },
  { id: 'reminders', path: '/reminders', title: (t) => t.followups, body: (t) => `مواعيد ${al(t.followup)} التي حدّدها الـ Call Center، والعملاء الذين لم يُتصل بهم بعد.` },
  { id: 'overdue', path: '/overdue', title: (t) => `${t.followups} المتأخرة`, body: (t) => `${t.leads} التي فات موعد متابعتها، وعددها يظهر بجانب اسم الصفحة في القائمة.` },
  { id: 'calls', path: '/calls', title: () => 'سجل المكالمات', body: () => 'جميع مكالمات هواتف الفريق: المُجابة وغير المُجابة والواردة والفائتة ومدة كل مكالمة.' },
  { id: 'reps', path: '/reps', title: (t) => `${t.reps} والأداء`, words: 'اداء موظفين هدف تارجت كول سنتر',
    body: () => 'أداء كل موظف اليوم مقارنةً بالهدف: عدد المكالمات ومدتها، وسبب أي تقصير، وتقرير شهري ويومي لكل موظف.' },
  { id: 'call-analytics', path: '/call-analytics', permission: 'leads.manage', title: () => 'تحليلات المكالمات',
    body: () => 'أرقام مكالمات الفريق في فترة تختارها: نسبة الرد، وأفضل وقت للاتصال، وترتيب كل موظف، وحالة هواتفهم.' },
  { id: 'distribution', path: '/distribution', permission: 'leads.manage', title: () => 'التوزيع والربط', words: 'ربط موظف سحب اساسي احتياطي',
    body: (t) => `اربط كل موظف Call Center بـ${t.unit} أساسي، ثم باحتياطي أول وثانٍ. يسحب من الأساسي حتى تنفد ${t.leads}، ثم ينتقل إلى الاحتياطي. لكل موظف ثلاثة أماكن فقط.` },
  { id: 'workload', path: '/workload', permission: 'leads.manage', title: () => 'حمل العمل والتوزيع اليدوي', body: (t) => `عدد ${t.leads} المفتوحة لدى كل موظف، وما ينتظر في ${t.pool}، ونقل ${t.leads} يدويًا.` },
  { id: 'team-watch', path: '/team-watch', permission: 'leads.manage', title: () => 'رقابة الفريق', words: 'رنات رنة محاولات حد مكالمات الموظف', body: (t) => `سرعة أول مكالمة لكل ${t.unit}، وكل تقصير في قواعد المتابعة يومًا بيوم، ومن المسؤول عنه. وفي «الرنّات على ${t.leads}»: بمن اتصل كل موظف، وكم مرة، وهل اكتمل الحد المتاح.` },
  { id: 'attendance', path: '/attendance', permission: 'accounts.view', title: () => 'الحضور والغياب', body: () => 'سجّل غياب الموظف أو إذنه، فلا يُحتسب عليه اليوم ولا تصله ليدز.' },
  { id: 'upload', path: '/upload', permission: 'uploads.manage', title: () => 'رفع الشيتات', words: 'اكسل ملف شيت جوجل رفع اضافة ليدز',
    body: (t) => `أضف ${t.leads} من ملف Excel أو CSV أو رابط Google Sheet إلى حملة، وحدّد الأعمدة، وراجع البيانات قبل الحفظ. لا يُضاف الرقم المكرر.`,
    steps: () => ['اختر الحملة.', 'ارفع الملف أو الصق رابط الشيت (شارك الشيت «لأي شخص لديه الرابط»).', 'اختر عمود الجوال (مطلوب) والاسم والواتساب.', 'اضغط «معاينة» وراجع: سيُضاف، مكرر، رقم غير صحيح.', 'أكّد الإضافة.'] },
  { id: 'doctors', path: '/doctors', permission: 'doctors.manage', title: (t) => t.units, words: 'دكتور طبيب مشروع فرع جهة اضافة',
    body: (t) => `بطاقة لكل ${t.unit} تضم بياناته ورسائله الجاهزة وصفحة ${al(t.place)} الخاصة به.`,
    steps: (t) => [`افتح «${t.units}» من القائمة.`, `اضغط زر إضافة ${t.unit}.`, 'اكتب الاسم والتخصص ورقم الهاتف والواتساب، ثم «إضافة».'] },
  { id: 'campaigns', path: '/campaigns', permission: 'doctors.manage', title: (t) => t.campaigns, words: 'حملة اعلان انشاء انشئ اعمل جديدة معالج',
    body: (t) => `كل حملة إعلانية في مكان واحد: ${t.units}، ورسائل الواتساب، والـ Call Center، ومصدر ${t.leads} (شيت أو ملف)، ورابط تسجيل ${t.leads}، ورابط النتائج.`,
    steps: (t) => [
      `افتح «${t.campaigns}» واضغط «إنشاء حملة جديدة».`,
      `البيانات: اسم الحملة و${al(t.service)}، ثم «إنشاء الحملة ومتابعة».`,
      `${t.units}: اختر «جميع ${t.units}» أو ${t.units} بعينهم.`,
      'الرسائل: رسائل الواتساب الجاهزة (يمكن نسخها من حملة أخرى).',
      `الـ Call Center: اختر من يسحب ${t.leads} الحملة.`,
      `مصدر ${t.leads}: رابط Google Sheet يُسحب منه الجديد تلقائيًا، أو رفع ملف Excel/CSV.`,
      `الروابط: رابط تسجيل ${t.leads} ورابط النتائج بكلمة مرور، ثم «إنهاء وحفظ الحملة».`,
    ] },
  { id: 'doctor-report', path: '/doctor-report', title: (t) => `تقرير ${al(t.unit)}`, body: (t) => `نتائج كل ${t.unit} في كل حملة: ${t.leads} و${t.bookings} و${t.visits}، في تقرير جاهز للطباعة.` },
  { id: 'clinic-pages', path: '/clinic-pages', permission: 'dashboard.view', title: (t) => `صفحات ${t.places}`, body: (t) => `رابط خاص لكل ${t.unit} يعرض نتائجه بكلمة مرور، مع إخفاء جزء من أرقام الهواتف.` },
  { id: 'media', path: '/media', permission: 'media.view', title: () => 'لوحة الميديا', body: (t) => `نتائج الإعلانات لكل ${t.unit}: ${t.leads} و${t.bookings} و${t.visits} خلال آخر 12 أسبوعًا.` },
  { id: 'finance', path: '/finance', permission: 'finance.view', title: () => 'حسابات الموظفين', body: (t) => `${t.cases} الخاصة بكل موظف في الشهر، ومن دُفع بونصه.` },
  { id: 'services', path: '/services', permission: 'services.manage', title: (t) => t.services, body: (t) => `${t.services} التي تظهر عند ${al(t.booking)} وفي الحملات. يمكنك إضافتها وتعديلها وإيقافها.` },
  { id: 'templates', path: '/templates', permission: 'templates.manage', title: () => 'نصوص الرسائل', body: () => 'رسائل واتساب الجاهزة التي يرسلها الـ Call Center بنقرة واحدة.' },
  { id: 'accounts', path: '/accounts', permission: 'accounts.manage', title: () => 'الحسابات والصلاحيات', words: 'موظف جديد حساب اضافة كول سنتر تطبيق',
    body: (t) => `أضف فريقك: يدخل ${t.reps} التطبيق برقم الهاتف وكلمة المرور.`,
    steps: () => ['اضغط «حساب جديد».', 'اكتب الاسم ورقم الهاتف والبريد، واختر الصلاحية (مثل Call Center)، ثم «إنشاء».', 'اضغط «أرسل التطبيق» ليصله رابط تحميل التطبيق على بريده.'] },
  { id: 'company-settings', path: '/settings/company', permission: 'settings.manage', title: () => 'إعدادات الشركة', body: () => 'اسم الشركة وشعارها ومجالها، وكل مصطلحات النظام.' },
  { id: 'call-policy', path: '/settings/call-policy', permission: 'settings.manage', title: () => 'سياسة المكالمات', body: () => 'ساعات العمل، وعدد المكالمات اليومية لكل عميل، وعدد أيام المتابعة، والإجراء بعد آخر محاولة.' },
  { id: 'lead-statuses', path: '/settings/lead-statuses', permission: 'settings.manage', title: () => 'حالات العملاء', body: () => 'حالات خاصة بشركتك، لكل منها نوع ولون، يختار منها الـ Call Center نتيجة المكالمة.' },
  { id: 'roles', path: '/settings/roles', permission: 'roles.view', title: () => 'الأدوار والصلاحيات', body: () => 'أنشئ دورًا مخصصًا وحدّد الصفحات المتاحة له.' },
  { id: 'billing', path: '/billing', permission: 'billing.view', title: () => 'الاشتراك والدفع', words: 'باقة اشتراك دفع تجديد', body: () => 'حالة الاشتراك، والباقات الشهرية والسنوية، والدفع، وسجل المدفوعات.' },
  { id: 'recordings', path: '/recordings', permission: 'recordings.manage', title: () => 'تسجيلات المكالمات', body: () => 'تسجيلات مكالمات الفريق المرفوعة من هواتفهم بعد كل مكالمة.' },
];

/** Rough Arabic stems, so «حملة» finds «الحملات» and «انشئ» finds «إنشاء». */
const stem = (w: string) => w.replace(/^(و|ف|ب)?(ال)/, '').replace(/(ات|ون|ين|ه|ة|ي)$/, '').replace(/^ا/, '').replace(/ا/g, '');
const words = (s: string) => [...new Set(s.split(/[^\p{L}\p{N}]+/u).map(foldText).filter((w) => w.length > 1).map(stem).filter((w) => w.length > 1))];

/** The pages that best answer `question`, among those the member may open (the four closest, or the whole list). */
export function searchGuide(question: string, t: Terms, permissions: readonly string[]) {
  const held = new Set(permissions);
  const pages = PAGES.filter((p) => !p.permission || held.has(p.permission)).map((p) => ({
    title: p.title(t), path: p.path, about: p.body(t), ...(p.steps ? { steps: p.steps(t) } : {}),
    head: words(`${p.title(t)} ${p.words ?? ''}`), text: words(`${p.body(t)} ${(p.steps?.(t) ?? []).join(' ')}`),
  }));
  const asked = words(question);
  const scored = pages
    .map((p) => ({ p, score: asked.reduce((a, w) => a + (p.head.includes(w) ? 3 : 0) + (p.text.includes(w) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score);
  const hits = scored.filter((s) => s.score > 0).slice(0, 4).map((s) => s.p);
  const shown = hits.length ? hits : pages;
  return { pages: shown.map(({ text: _t, head: _h, ...rest }) => rest), note: hits.length ? undefined : 'لا تطابق مباشر؛ هذه كل الصفحات المتاحة لهذا المستخدم' };
}

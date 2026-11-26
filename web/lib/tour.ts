/**
 * The welcome tour: the windows that open the first time someone signs in and explain, one at a time, every part of
 * the dashboard they can reach. The steps follow the menu the person actually has (their permissions decide it), in
 * the company's own words, so a custom role, the media buyer and the platform admin each get their own tour.
 * Pure data: the window (components/shell/OnboardingTour) only shows what this returns.
 */
import { NAV_ICON } from './nav';
import { withAl, type Terms } from './terms';

export interface TourStep {
  /** Stable key, also the menu item it points at when `target` is set. */
  id: string;
  /** The menu item (`data-tour` on the sidebar link) the window points at; none = a centred window. */
  target?: string;
  /** Material Symbols icon name. */
  icon: string;
  title: string;
  body: string;
  /** The buttons that matter on that page, in one short line. */
  tip?: string;
}

type Copy = (t: Terms) => Omit<TourStep, 'id' | 'target'>;

/** One window per company page. Modern Standard Arabic, two short sentences at most, then the buttons worth knowing. */
const COMPANY_PAGES: Record<string, Copy> = {
  overview: () => ({
    icon: 'query_stats',
    title: 'نظرة عامة',
    body: 'ملخص يومك في شاشة واحدة: العملاء والمكالمات ونسبة الرد والحجوزات والمتابعات المتأخرة.',
    tip: 'من هنا تنسخ رابط تحميل تطبيق الـ Setter، وتتابع ما ينقص كل جهة حتى يكتمل تجهيزها.',
  }),
  leads: (t) => ({
    icon: 'group',
    title: t.clients,
    body: `كل ${t.leads} الشركة بحالاتها، مع البحث والفلاتر وعدد كل حالة.`,
    tip: 'حدّد أكثر من صف لتغلقها أو تنقلها لـ Setter آخر، وصدّر القائمة إلى Excel.',
  }),
  worksheet: (t) => ({
    icon: 'fact_check',
    title: `متابعة ${t.clients}`,
    body: 'الشيت اليومي في صورة جدول: كل عميل وأوقات محاولاته ونتيجتها.',
    tip: 'انسخ أرقام الهواتف أو صدّر الجدول بضغطة.',
  }),
  bookings: (t) => ({
    icon: 'event',
    title: `${t.bookings} والتذكيرات`,
    body: `${t.bookings} حسب اليوم، ونتيجة مكالمة التذكير لكل منها.`,
    tip: `سجّل الحضور أو عدمه لعدة ${t.bookings} معًا، وغيّر الميعاد أو ألغِ من نفس الصف.`,
  }),
  reminders: (t) => ({
    icon: 'notifications_active',
    title: t.followups,
    body: `مواعيد ${withAl(t.followup)} التي وعد بها الـ Setter، ومن لم يُتصل به بعد، واليوم الثاني من المحاولات.`,
    tip: 'حدّد صفوفًا وحوّلها لـ Setter آخر عند الغياب.',
  }),
  'plan-start': (t) => ({
    icon: 'healing',
    title: t.plan,
    body: `متابعة من حضر: هل بدأ ${t.plan} أم يحتاج اتصالًا؟`,
  }),
  overdue: (t) => ({
    icon: 'alarm',
    title: `${t.followups} المتأخرة`,
    body: `${t.leads} فات موعد متابعتها. العدّاد بجانب الاسم في القائمة يخبرك بعددها في أي وقت.`,
  }),
  calls: () => ({
    icon: 'call',
    title: 'سجل المكالمات',
    body: 'كل مكالمة من موبايلات الفريق: ما رُدّ عليه، والرنّات، والواردة، والفائتة، ووقت الكلام.',
  }),
  reps: (t) => ({
    icon: 'groups',
    title: `${t.reps} والأداء`,
    body: 'أداء كل موظف اليوم مقابل التارجت: المكالمات والدقائق، وسبب أي تقصير.',
  }),
  distribution: (t) => ({
    icon: 'hub',
    title: 'التوزيع والربط',
    body: `اربط كل Setter ب${t.unit} رئيسي، ثم احتياطي أول وثانٍ. يسحب من الرئيسي حتى ينتهي، ثم ينتقل للاحتياطي.`,
    tip: `يمكنك ربطه بحملة محددة؛ بدون حملة يسحب من كل ${t.leads} ${withAl(t.unit)}.`,
  }),
  workload: (t) => ({
    icon: 'balance',
    title: 'حمل العمل والتوزيع اليدوي',
    body: `من معه كم ${t.lead} مفتوح، وما ينتظر في ${t.pool}.`,
    tip: `وزّع يدويًا أو أرجع ${t.leads} موظف غائب إلى ${t.pool}.`,
  }),
  attendance: () => ({
    icon: 'event_available',
    title: 'الحضور والغياب',
    body: 'سجّل غياب أي موظف أو إذنه، فلا يُحسب عليه يومه ولا تصله ليدز.',
  }),
  upload: (t) => ({
    icon: 'database',
    title: 'رفع الشيتات',
    body: `أضف ${t.leads} من ملف Excel أو رابط Google Sheet، واربط الأعمدة، وراجع قبل الحفظ. الرقم المكرر لا يُضاف أبدًا.`,
    tip: 'يمكنك التراجع عن أي رفعة سابقة.',
  }),
  doctors: (t) => ({
    icon: 'stethoscope',
    title: t.units,
    body: `بطاقة لكل ${t.unit}: بياناته، ورسائله الجاهزة، وصفحة ${withAl(t.place)} الخاصة به.`,
    tip: `ابدأ بإضافة ${t.unit}، ثم افتح «صفحة ${withAl(t.unit)}» لإكمال بياناته.`,
  }),
  campaigns: (t) => ({
    icon: 'campaign',
    title: t.campaigns,
    body: `كل حملة إعلانية في مكان واحد: ${t.units}، والرسائل، والـ Setters، ومصدر ${t.leads}، ورابط النتائج.`,
    tip: '«+ حملة جديدة» يفتح معالجًا من ست خطوات، و«+ إضافة ليدز» يضيف ملفًا أو شيتًا في أي وقت.',
  }),
  'doctor-report': (t) => ({
    icon: 'summarize',
    title: `تقرير ${withAl(t.unit)}`,
    body: `نتائج كل ${t.unit} حسب كل حملة: ${t.leads} و${t.bookings} و${t.visits}، جاهزة للطباعة.`,
  }),
  'clinic-pages': (t) => ({
    icon: 'storefront',
    title: `صفحات ${t.places}`,
    body: `رابط خاص لكل ${t.unit} يرى منه نتائجه دون دخول، وأرقام الهواتف مخفية جزئيًا.`,
    tip: 'انسخ الرابط وأرسله، أو أنشئه إن لم يكن موجودًا.',
  }),
  media: (t) => ({
    icon: 'monitoring',
    title: 'داشبورد الميديا',
    body: `نتائج الإعلانات لكل ${t.unit}: ${t.leads} و${t.bookings} و${t.visits}، واهتمام العملاء، وآخر ١٢ أسبوعًا.`,
    tip: 'اختر الفترة، وافتح التقرير الأسبوعي، وصدّر ما تحتاجه.',
  }),
  finance: (t) => ({
    icon: 'payments',
    title: 'حسابات الموظفين',
    body: `${t.cases} كل موظف، والبونص، والمرتبات.`,
  }),
  services: (t) => ({
    icon: 'tune',
    title: t.services,
    body: `${t.services} التي تظهر في ${withAl(t.booking)} وفي الحملات. أضف أو عدّل أو أوقف أيًّا منها.`,
  }),
  templates: () => ({
    icon: 'chat',
    title: 'نصوص الرسائل',
    body: 'رسائل واتساب الجاهزة التي يرسلها الـ Setter بضغطة. عدّلها كما تريد، أو أرجع النص الأصلي.',
  }),
  accounts: (t) => ({
    icon: 'manage_accounts',
    title: 'الحسابات والصلاحيات',
    body: `أضف فريقك: ${t.reps} يدخلون التطبيق برقم الهاتف، وحساب ${t.media_buyer} واحد يرى داشبورد الميديا فقط.`,
    tip: 'عدّل بيانات أي موظف وكلمة مروره من نفس الصف.',
  }),
  'company-settings': () => ({
    icon: 'settings',
    title: 'إعدادات الشركة',
    body: 'الاسم والشعار والمجال، وكل كلمة في النظام: الكيانات وحالات العميل والأزرار. ما تغيّره يظهر في الويب والتطبيق.',
  }),
  'call-policy': () => ({
    icon: 'phone_in_talk',
    title: 'سياسة المكالمات',
    body: 'ساعات العمل، وعدد المكالمات يوميًا على كل عميل، وعدد أيام المتابعة، وما يحدث بعد آخر محاولة.',
    tip: 'خارج ساعات العمل لا يستطيع أحد سحب ليدز.',
  }),
  'lead-statuses': () => ({
    icon: 'label',
    title: 'حالات العملاء',
    body: 'حالات شركتك الخاصة، لكل حالة نوع ولون. يختار منها الـ Setter نتيجة المكالمة، وتُحسب بها نتائج الحملات.',
  }),
  roles: () => ({
    icon: 'admin_panel_settings',
    title: 'الأدوار والصلاحيات',
    body: 'أنشئ دورًا مخصصًا واختر الصفحات التي يراها. القائمة الجانبية لكل موظف تتبع دوره.',
  }),
  billing: () => ({
    icon: 'receipt_long',
    title: 'الاشتراك والدفع',
    body: 'حالة اشتراكك، والباقات الشهرية والسنوية، والدفع، وسجل المدفوعات.',
    tip: 'تبدأ كل شركة بتجربة مجانية؛ اشترك قبل انتهائها حتى لا يتوقف الفريق.',
  }),
  recordings: () => ({
    icon: 'graphic_eq',
    title: 'تسجيلات المكالمات',
    body: 'تسجيلات مكالمات فريقك تُرفع من موبايلاتهم تلقائيًا بعد كل مكالمة. استمع لأي تسجيل من هنا أو من صفحة العميل.',
  }),
};

const PLATFORM_PAGES: Record<string, Omit<TourStep, 'id' | 'target'>> = {
  platform: { icon: 'dashboard', title: 'نظرة عامة', body: 'ما يحتاج تدخّلك الآن: دفعات تنتظر المراجعة وشركات تحتاج متابعة، مع أرقام المنصة.' },
  'platform-companies': { icon: 'apartment', title: 'الشركات', body: 'كل الشركات بحالة اشتراكها. افتح أي شركة لتمدّ اشتراكها، أو توقفها، أو تعدّل بياناتها وموظفيها.' },
  'platform-payments': { icon: 'fact_check', title: 'مراجعة المدفوعات', body: 'تحويلات InstaPay التي أرسلتها الشركات. «اقبل» يفعّل الاشتراك فورًا، و«ارفض» يعيده للشركة مع ملاحظتك.' },
  'platform-plans': { icon: 'sell', title: 'الباقات والأسعار', body: 'الباقات التي تظهر كبطاقات في صفحة الاشتراك. أضف باقة وسعرًا شهريًا أو سنويًا، وميّز «الأكثر اختيارًا».' },
  'platform-app-release': { icon: 'system_update', title: 'إصدار التطبيق', body: 'ارفع ملف APK جديدًا لتطبيق الـ Setter؛ يحلّ محل القديم، وتنسخ كل شركة رابط تحميله من لوحتها.' },
  'platform-recordings': { icon: 'graphic_eq', title: 'تسجيلات المكالمات', body: 'تسجيلات أي شركة، متى أردت.' },
  'platform-support': { icon: 'support_agent', title: 'الدعم', body: 'محادثات مديري الشركات معك. ردّك يصلهم في زر المحادثة داخل لوحتهم.' },
};

const REPLAY = 'يمكنك إعادة هذه الجولة في أي وقت من زر «جولة تعريفية» أسفل القائمة.';

/** The company tour for the menu items a person can reach, in menu order. */
export function companyTour(navIds: readonly string[], t: Terms, who: { name?: string; owner: boolean; mediaOnly: boolean }): TourStep[] {
  const first = who.name?.trim().split(/\s+/)[0];
  const hello = first ? `أهلًا ${first}` : 'أهلًا بك';
  const intro: TourStep = who.mediaOnly
    ? { id: 'intro', icon: 'waving_hand', title: `${hello} في متفرّد`, body: `هذه لوحتك كـ ${t.media_buyer}: نتائج الإعلانات لكل ${t.unit}، من أول ${t.lead} حتى ${withAl(t.visit)}.`, tip: 'جولة قصيرة تعرّفك بما أمامك.' }
    : {
        id: 'intro',
        icon: 'waving_hand',
        title: `${hello} في متفرّد`,
        body: who.owner
          ? `شركتك جاهزة، وتجربتك المجانية بدأت. في دقيقتين نمرّ على كل قسم في القائمة لتعرف أين تجد كل شيء.`
          : 'نمرّ معًا على الأقسام المتاحة لك في القائمة، قسمًا قسمًا.',
        tip: 'استخدم «التالي» و«السابق»، أو أسهم لوحة المفاتيح.',
      };
  const pages = navIds
    .filter((id, i) => COMPANY_PAGES[id] && navIds.indexOf(id) === i)
    .map((id): TourStep => { const c = COMPANY_PAGES[id](t); return { id, target: id, ...c, icon: NAV_ICON[id] ?? c.icon }; });
  const canSetUp = ['doctors', 'campaigns', 'accounts', 'distribution'].every((id) => navIds.includes(id));
  const outro: TourStep = canSetUp
    ? {
        id: 'start',
        icon: 'rocket_launch',
        title: 'ابدأ من هنا',
        body: `أول عميل يصلك بعد أربع خطوات: أضف ${t.units}، ثم أنشئ حملة واربط شيت ${t.leads}، ثم أضف ${t.reps} من «الحسابات والصلاحيات»، ثم اربطهم ب${withAl(t.units)} من «التوزيع والربط».`,
        tip: `بعدها انسخ رابط التطبيق من «نظرة عامة» وأرسله لفريقك. ${REPLAY}`,
      }
    : { id: 'done', icon: 'task_alt', title: 'انتهت الجولة', body: 'أنت جاهز للعمل.', tip: REPLAY };
  return [intro, ...pages, outro];
}

/** The platform administrator's tour of /platform. */
export function platformTour(navIds: readonly string[], name?: string): TourStep[] {
  const first = name?.trim().split(/\s+/)[0];
  return [
    { id: 'intro', icon: 'waving_hand', title: first ? `أهلًا ${first}` : 'أهلًا بك', body: 'هذه لوحة إدارة المنصة: الشركات، والاشتراكات، والمدفوعات، وتطبيق الـ Setter، والدعم.' },
    ...navIds.filter((id) => PLATFORM_PAGES[id]).map((id): TourStep => ({ id, target: id, ...PLATFORM_PAGES[id], icon: NAV_ICON[id] ?? PLATFORM_PAGES[id].icon })),
    { id: 'done', icon: 'task_alt', title: 'انتهت الجولة', body: 'كل شركة جديدة تسجّل تبدأ بتجربة مجانية وتظهر لك في «الشركات».', tip: REPLAY },
  ];
}

/** Where the browser remembers that this person finished the tour (a fast path; the server keeps the real flag). */
export const tourStorageKey = (userId: string) => `motfried.tour.${userId}`;

/** The event the sidebar's «جولة تعريفية» button fires to open the tour again. */
export const TOUR_OPEN_EVENT = 'motfried:tour';

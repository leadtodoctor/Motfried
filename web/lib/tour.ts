/**
 * The welcome tour: the windows that open the first time someone signs in and explain, one at a time, every part of
 * the dashboard they can reach. The steps follow the menu the person actually has (their permissions decide it), in
 * the company's own words, so a custom role, the media buyer and the platform admin each get their own tour.
 * Pure data: the window (components/shell/OnboardingTour) only shows what this returns.
 */
import { NAV, NAV_ICON, SAAS_NAV, withInline } from './nav';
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
  /** A whole menu section the window points at (`data-group-title` on the sidebar), instead of one item. */
  group?: string;
  /** The pages of that section the person can open, each with one line on what it is for. */
  list?: { title: string; body: string }[];
}

type Copy = (t: Terms) => Omit<TourStep, 'id' | 'target'>;

/** One window per company page. Modern Standard Arabic, two short sentences at most, then the buttons worth knowing. */
const COMPANY_PAGES: Record<string, Copy> = {
  overview: () => ({
    icon: 'query_stats',
    title: 'نظرة عامة',
    body: 'كل شيء في شاشة واحدة: الليدز الداخلة لكل جهة وحملة، والحجوزات والكشوفات، ونتائج المكالمات بنسبها، وما يحتاج إلى تدخّلك اليوم.',
    tip: 'اضغط على أي رقم لترى من عمل كم ولأي جهة. وانسخ من هنا رابط تحميل تطبيق الـ Call Center.',
  }),
  leads: (t) => ({
    icon: 'group',
    title: t.clients,
    body: `جميع ${t.leads} في الشركة وحالاتها، مع البحث والتصفية وعدد كل حالة.`,
    tip: 'حدّد عدة صفوف لإغلاقها أو نقلها إلى موظف Call Center آخر، وصدّر القائمة إلى Excel.',
  }),
  worksheet: (t) => ({
    icon: 'fact_check',
    title: `متابعة ${t.clients}`,
    body: 'جدول يومي يعرض كل عميل وأوقات الاتصال به ونتيجة كل محاولة.',
    tip: 'انسخ أرقام الهواتف أو صدّر الجدول بنقرة واحدة.',
  }),
  bookings: (t) => ({
    icon: 'event',
    title: `${t.bookings} والتذكيرات`,
    body: `${t.bookings} مرتبة حسب اليوم، مع نتيجة مكالمة التذكير لكل منها.`,
    tip: `سجّل الحضور أو الغياب لعدة ${t.bookings} دفعة واحدة، وعدّل الموعد أو ألغِه من الصف نفسه.`,
  }),
  reminders: (t) => ({
    icon: 'notifications_active',
    title: t.followups,
    body: `مواعيد ${withAl(t.followup)} التي حدّدها الـ Call Center، والعملاء الذين لم يُتصل بهم بعد، ومحاولات اليوم الثاني.`,
    tip: 'عند غياب موظف، حدّد صفوفه وحوّلها إلى موظف Call Center آخر.',
  }),
  'plan-start': (t) => ({
    icon: 'healing',
    title: t.plan,
    body: `متابعة من حضر: هل بدأ ${t.plan} أم يحتاج إلى اتصال؟`,
    tip: `صفِّ بـ${withAl(t.unit)} أو ${withAl(t.campaign)} أو الموظف، أو ابحث باسم العميل أو أي رقم له.`,
  }),
  overdue: (t) => ({
    icon: 'alarm',
    title: `${t.followups} المتأخرة`,
    body: `${t.leads} التي فات موعد متابعتها، ويظهر عددها دائمًا بجانب اسم الصفحة في القائمة.`,
  }),
  calls: () => ({
    icon: 'call',
    title: 'سجل المكالمات',
    body: 'جميع مكالمات هواتف الفريق: المُجابة، وغير المُجابة، والواردة، والفائتة، ومدة كل مكالمة.',
  }),
  'call-analytics': () => ({
    icon: 'monitoring',
    title: 'تحليلات المكالمات',
    body: 'أرقام مكالمات الفريق في فترة تختارها: المُجابة وغير المُجابة، ونسبة الرد، وأفضل وقت للاتصال، وترتيب كل موظف Call Center، وحالة هواتفهم.',
  }),
  reps: (t) => ({
    icon: 'groups',
    title: `${t.reps} والأداء`,
    body: 'أداء كل موظف اليوم مقارنةً بالهدف: عدد المكالمات ومدتها، وسبب أي تقصير.',
  }),
  distribution: (t) => ({
    icon: 'hub',
    title: 'التوزيع والربط',
    body: `اربط كل موظف Call Center بـ${t.unit} أساسي، ثم باحتياطي أول وثانٍ. يسحب من الأساسي حتى تنفد ${t.leads}، ثم ينتقل إلى الاحتياطي.`,
    tip: `يمكنك ربطه بحملة محددة، وإلا يسحب من جميع ${t.leads} ${withAl(t.unit)}.`,
  }),
  workload: (t) => ({
    icon: 'balance',
    title: 'حمل العمل والتوزيع اليدوي',
    body: `عدد ${t.leads} المفتوحة لدى كل موظف، وما ينتظر في ${t.pool}.`,
    tip: `وزّع يدويًا، أو أعد ${t.leads} الموظف الغائب إلى ${t.pool}.`,
  }),
  attendance: () => ({
    icon: 'event_available',
    title: 'الحضور والغياب',
    body: 'سجّل غياب الموظف أو إذنه، فلا يُحتسب عليه اليوم ولا تصله ليدز.',
  }),
  upload: (t) => ({
    icon: 'database',
    title: 'رفع الشيتات',
    body: `أضف ${t.leads} من ملف Excel أو رابط Google Sheet، وحدّد الأعمدة، وراجع البيانات قبل الحفظ. لا يُضاف الرقم المكرر.`,
    tip: 'يمكنك التراجع عن أي عملية رفع سابقة.',
  }),
  doctors: (t) => ({
    icon: 'stethoscope',
    title: t.units,
    body: `بطاقة لكل ${t.unit} تضم بياناته ورسائله الجاهزة وصفحة ${withAl(t.place)} الخاصة به.`,
    tip: `أضف ${t.unit}، ثم افتح «صفحة ${withAl(t.unit)}» لاستكمال بياناته.`,
  }),
  campaigns: (t) => ({
    icon: 'campaign',
    title: t.campaigns,
    body: `كل حملة إعلانية في مكان واحد: ${t.units}، والرسائل العامة أو الخاصة بكل ${t.unit}، والـ Call Center، ومصدر ${t.leads}، ورابط تسجيل ${t.leads}، ورابط النتائج.`,
    tip: 'زر «+ حملة جديدة» يفتح معالجًا من ست خطوات، و«نسخ رابط التسجيل» ينسخ رابط الفورم لإرساله، و«+ إضافة ليدز» يضيف ملفًا أو شيتًا في أي وقت.',
  }),
  'doctor-report': (t) => ({
    icon: 'summarize',
    title: `تقرير ${withAl(t.unit)}`,
    body: `نتائج كل ${t.unit} في كل حملة: ${t.leads} و${t.bookings} و${t.visits}، في تقرير جاهز للطباعة.`,
  }),
  'clinic-pages': (t) => ({
    icon: 'storefront',
    title: `صفحات ${t.places}`,
    body: `رابط خاص لكل ${t.unit} يعرض نتائجه بكلمة مرور، مع إخفاء جزء من أرقام الهواتف.`,
    tip: 'انسخ الرابط وأرسله، أو أنشئه إن لم يوجد.',
  }),
  media: (t) => ({
    icon: 'monitoring',
    title: 'لوحة الميديا',
    body: `نتائج الإعلانات لكل ${t.unit}: ${t.leads} و${t.bookings} و${t.visits}، ومدى اهتمام العملاء خلال آخر 12 أسبوعًا.`,
    tip: 'اختر الفترة، وافتح التقرير الأسبوعي، وصدّر ما تحتاج إليه.',
  }),
  finance: (t) => ({
    icon: 'payments',
    title: 'حسابات الموظفين',
    body: `${t.cases} الخاصة بكل موظف في الشهر: من بدأ ${t.plan}، ومن دُفع بونصه.`,
    tip: `في «${t.cases}» صفِّ بـ${withAl(t.place)} فتظهر أسماء موظفي الـ Call Center العاملين معه فقط، وسجّل «بدأت» و«تم دفع البونص» من الصف نفسه.`,
  }),
  'team-watch': (t) => ({
    icon: 'visibility',
    title: 'رقابة الفريق',
    body: `سرعة أول مكالمة لكل ${t.unit}، وكل تقصير في قواعد المتابعة يومًا بيوم، ومن المسؤول عنه. وفي «الرنّات على ${t.leads}»: بمن اتصل كل موظف، وكم مرة، وهل اكتمل الحد المتاح.`,
    tip: 'اضغط على اسم الموظف لترى تحذيراته أو رنّاته فقط.',
  }),
  services: (t) => ({
    icon: 'tune',
    title: t.services,
    body: `${t.services} التي تظهر عند ${withAl(t.booking)} وفي الحملات. يمكنك إضافتها وتعديلها وإيقافها.`,
  }),
  templates: () => ({
    icon: 'chat',
    title: 'نصوص الرسائل',
    body: 'رسائل واتساب الجاهزة التي يرسلها الـ Call Center بنقرة واحدة. عدّلها كما تشاء، أو استعد النص الأصلي.',
  }),
  accounts: (t) => ({
    icon: 'manage_accounts',
    title: 'الحسابات والصلاحيات',
    body: `أضف فريقك: يدخل فريق ${t.reps} التطبيق برقم الهاتف، ويرى حساب ${t.media_buyer} الواحد لوحة الميديا فقط.`,
    tip: 'عدّل بيانات أي موظف وكلمة مروره من الصف نفسه.',
  }),
  'company-settings': () => ({
    icon: 'settings',
    title: 'إعدادات الشركة',
    body: 'اسم الشركة وشعارها ومجالها، وكل مصطلحات النظام من كيانات وحالات وأزرار. يظهر أي تعديل في الموقع والتطبيق.',
  }),
  'call-policy': () => ({
    icon: 'phone_in_talk',
    title: 'سياسة المكالمات',
    body: 'ساعات العمل، وعدد المكالمات اليومية لكل عميل، وعدد أيام المتابعة، والإجراء بعد آخر محاولة.',
    tip: 'لا يمكن سحب الليدز خارج ساعات العمل.',
  }),
  'lead-statuses': () => ({
    icon: 'label',
    title: 'حالات العملاء',
    body: 'حالات خاصة بشركتك، لكل منها نوع ولون. يختار منها الـ Call Center نتيجة المكالمة، وتُحتسب بها نتائج الحملات.',
  }),
  roles: () => ({
    icon: 'admin_panel_settings',
    title: 'الأدوار والصلاحيات',
    body: 'أنشئ دورًا مخصصًا وحدّد الصفحات المتاحة له، فتظهر لكل موظف القائمة الخاصة بدوره.',
  }),
  billing: () => ({
    icon: 'receipt_long',
    title: 'الاشتراك والدفع',
    body: 'حالة الاشتراك، والباقات الشهرية والسنوية، والدفع، وسجل المدفوعات.',
    tip: 'تبدأ كل شركة بفترة تجريبية مجانية، فاشترك قبل انتهائها كي لا يتوقف العمل.',
  }),
  'assistant-credits': () => ({
    icon: 'smart_toy',
    title: 'رصيد المساعد الذكي',
    body: 'رصيد طلبات المساعد الذكي في نافذة المحادثة: كل رسالة له تُحسب طلبًا واحدًا، وتُشحن الباقات من هنا.',
    tip: 'أول استخدام للمساعد فيه 5 طلبات مجانية.',
  }),
  recordings: () => ({
    icon: 'graphic_eq',
    title: 'تسجيلات المكالمات',
    body: 'تُرفع تسجيلات مكالمات فريقك من هواتفهم تلقائيًا بعد كل مكالمة، ويمكنك الاستماع إليها من هنا أو من صفحة العميل.',
  }),
};

const PLATFORM_PAGES: Record<string, Omit<TourStep, 'id' | 'target'>> = {
  platform: { icon: 'dashboard', title: 'نظرة عامة', body: 'ما يحتاج إلى تدخّلك الآن: دفعات بانتظار المراجعة وشركات تحتاج إلى متابعة، مع أرقام المنصة.' },
  'platform-companies': { icon: 'apartment', title: 'الشركات', body: 'جميع الشركات وحالة اشتراك كل منها. افتح أي شركة لتمديد اشتراكها أو إيقافها أو تعديل بياناتها وموظفيها.' },
  'platform-payments': { icon: 'fact_check', title: 'مراجعة المدفوعات', body: 'تحويلات InstaPay المرسلة من الشركات. زر «قبول» يفعّل الاشتراك فورًا، وزر «رفض» يعيد الطلب إلى الشركة مع ملاحظتك.' },
  'platform-assistant-credits': { icon: 'smart_toy', title: 'رصيد المساعد الذكي', body: 'طلبات شحن رصيد المساعد من الشركات، وأرصدة كل شركة، وباقات الشحن وأسعارها. «قبول» يضيف الطلبات لرصيد الشركة فورًا.' },
  'platform-plans': { icon: 'sell', title: 'الباقات والأسعار', body: 'الباقات المعروضة في صفحة الاشتراك. أضف باقة بسعر شهري أو سنوي، وميّز الباقة «الأكثر اختيارًا».' },
  'platform-meetings': { icon: 'event', title: 'مواعيد الاشتراك', body: 'مواعيد حجزتها الشركات حين لم تجد باقة تناسبها. تواصل معها، أكّد الموعد، وبعد الاجتماع أنشئ لها باقة خاصة.' },
  'platform-app-release': { icon: 'system_update', title: 'إصدار التطبيق', body: 'ارفع ملف APK جديدًا لتطبيق الـ Call Center ليحل محل القديم، وتنسخ كل شركة رابط التحميل من لوحتها.' },
  'platform-recordings': { icon: 'graphic_eq', title: 'تسجيلات المكالمات', body: 'تسجيلات مكالمات أي شركة في أي وقت.' },
  'platform-complaints': { icon: 'feedback', title: 'الشكاوى والاقتراحات', body: 'ما يرسله موظفو الشركات من التطبيق: المشكلة وصورتها، ومن أرسلها ومن أي شركة. غيّر حالتها إلى «قيد المراجعة» ثم «تمت».' },
  'platform-support': { icon: 'support_agent', title: 'الدعم', body: 'محادثات مسؤولي الشركات معك، ويصلهم ردّك في نافذة المحادثة داخل لوحتهم.' },
};

const REPLAY = 'يمكنك إعادة الجولة في أي وقت من زر «جولة تعريفية» أسفل القائمة.';

/** The menu section of every company page, as the sidebar prints it (the overview sits in the untitled first one). */
const SECTION_OF: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  let group = 'main';
  for (const n of withInline(NAV).concat(SAAS_NAV)) {
    if (n.group) group = n.group;
    out[n.id] = group;
  }
  return out;
})();

/** One window per menu section: what the section is for, in the company's own words. */
const SECTIONS: { group: string; title: string; icon: string; body: (t: Terms) => string; tip?: (t: Terms) => string }[] = [
  {
    group: 'main',
    title: 'قسم النظرة العامة',
    icon: 'query_stats',
    body: (t) => `صفحتك الرئيسية لمتابعة أداء الشركة كل يوم: ${t.leads} الداخلة لكل ${t.unit} ولكل ${t.campaign}، و${t.bookings} و${t.visits}، ونتائج المكالمات بنسبها، وما يحتاج إلى تدخّلك اليوم.`,
    tip: (t) => `اضغط على أي رقم لترى تفاصيله حسب الموظف و${withAl(t.unit)}، وانسخ من هنا رابط تحميل تطبيق ${t.reps}.`,
  },
  {
    group: 'العمل اليومي',
    title: 'قسم العمل اليومي',
    icon: 'today',
    body: (t) => `ما يعمل عليه فريقك كل يوم: ${t.clients} وحالاتهم، والمتابعات ومواعيدها، و${t.bookings} وتذكيراتها، وسجل كل مكالمة جرت.`,
  },
  {
    group: 'الفريق',
    title: 'قسم الفريق',
    icon: 'groups',
    body: (t) => `متابعة فريق ${t.reps}: أداء كل موظف مقارنةً بهدفه، وتوزيع ${t.leads} على الموظفين، وحضورهم وغيابهم.`,
  },
  {
    group: 'البيانات',
    title: 'قسم البيانات',
    icon: 'database',
    body: (t) => `مصادر ${t.leads} وكل ما يخص ${t.units} و${t.campaigns}: رفع الملفات، وبطاقة كل ${t.unit}، والتقارير والصفحات الخاصة به.`,
  },
  {
    group: 'المالية',
    title: 'قسم المالية',
    icon: 'payments',
    body: (t) => `${t.cases} الخاصة بكل موظف في الشهر، ومن بدأ منها ${t.plan}، ومن دُفع بونصه ومن لم يُدفع بعد.`,
  },
  {
    group: 'الإعدادات',
    title: 'قسم الإعدادات',
    icon: 'settings',
    body: () => 'تخصيص النظام لشركتك: الخدمات، ونصوص الرسائل، والحسابات والأدوار، وسياسة المكالمات، وحالات العملاء، والاشتراك، وتسجيلات المكالمات.',
  },
];

/** The first sentence of a page's description: enough to say what the page is for inside a section window. */
const firstSentence = (text: string) => {
  const end = text.search(/[.؟!](\s|$)/);
  return (end > 0 ? text.slice(0, end + 1) : text).trim();
};

/** The company tour: a welcome, then one window per menu section the person can reach, in menu order. */
export function companyTour(navIds: readonly string[], t: Terms, who: { name?: string; owner: boolean; mediaOnly: boolean }): TourStep[] {
  const first = who.name?.trim().split(/\s+/)[0];
  const hello = first ? `أهلًا ${first}` : 'أهلًا بك';
  const reachable = navIds.filter((id, i) => COMPANY_PAGES[id] && navIds.indexOf(id) === i);
  if (who.mediaOnly) {
    const pages = reachable.map((id): TourStep => { const c = COMPANY_PAGES[id](t); return { id, target: id, ...c, icon: NAV_ICON[id] ?? c.icon }; });
    return [
      { id: 'intro', icon: 'waving_hand', title: `${hello} في متفرّد`, body: `هذه لوحتك بصفتك ${t.media_buyer}: نتائج الإعلانات لكل ${t.unit}، من وصول ${withAl(t.lead)} حتى ${withAl(t.visit)}.`, tip: 'جولة قصيرة تعرّفك بمحتوى اللوحة.' },
      ...pages,
      { id: 'done', icon: 'task_alt', title: 'انتهت الجولة', body: 'أنت الآن جاهز للعمل.', tip: REPLAY },
    ];
  }
  const intro: TourStep = {
    id: 'intro',
    icon: 'waving_hand',
    title: `${hello} في متفرّد`,
    body: who.owner
      ? 'شركتك جاهزة، وبدأت فترتك التجريبية المجانية. في دقيقتين نتعرّف معًا على أقسام القائمة قسمًا قسمًا.'
      : 'نتعرّف معًا على أقسام القائمة المتاحة لك، قسمًا قسمًا.',
    tip: 'تنقّل بزرّي «التالي» و«السابق» أو بأسهم لوحة المفاتيح.',
  };
  const sections = SECTIONS.flatMap((sec): TourStep[] => {
    const ids = reachable.filter((id) => SECTION_OF[id] === sec.group);
    if (!ids.length) return [];
    const list = ids.map((id) => { const c = COMPANY_PAGES[id](t); return { title: c.title, body: firstSentence(c.body) }; });
    const lone = sec.group === 'main';
    return [{
      id: `section-${sec.group}`,
      group: lone ? undefined : sec.group,
      target: lone ? ids[0] : undefined,
      icon: sec.icon,
      title: sec.title,
      body: sec.body(t),
      tip: sec.tip?.(t),
      list: lone ? undefined : list,
    }];
  });
  const canSetUp = ['doctors', 'campaigns', 'accounts', 'distribution'].every((id) => navIds.includes(id));
  const outro: TourStep = canSetUp
    ? {
        id: 'start',
        icon: 'rocket_launch',
        title: 'ابدأ من هنا',
        body: `يصلك أول عميل بعد أربع خطوات: أضف ${t.units}، وأنشئ حملة واربط شيت ${t.leads}، وأضف ${t.reps} من «الحسابات والصلاحيات»، ثم اربطهم بـ${withAl(t.units)} من «التوزيع والربط».`,
        tip: `ثم انسخ رابط التطبيق من «نظرة عامة» وأرسله إلى فريقك. ${REPLAY}`,
      }
    : { id: 'done', icon: 'task_alt', title: 'انتهت الجولة', body: 'أنت الآن جاهز للعمل.', tip: REPLAY };
  return [intro, ...sections, outro];
}

/** The platform administrator's tour of /platform. */
export function platformTour(navIds: readonly string[], name?: string): TourStep[] {
  const first = name?.trim().split(/\s+/)[0];
  return [
    { id: 'intro', icon: 'waving_hand', title: first ? `أهلًا ${first}` : 'أهلًا بك', body: 'هذه لوحة إدارة المنصة: الشركات، والاشتراكات، والمدفوعات، وتطبيق الـ Call Center، والدعم الفني.' },
    ...navIds.filter((id) => PLATFORM_PAGES[id]).map((id): TourStep => ({ id, target: id, ...PLATFORM_PAGES[id], icon: NAV_ICON[id] ?? PLATFORM_PAGES[id].icon })),
    { id: 'done', icon: 'task_alt', title: 'انتهت الجولة', body: 'تبدأ كل شركة جديدة بفترة تجريبية مجانية، وتظهر في صفحة «الشركات».', tip: REPLAY },
  ];
}

/** Where the browser remembers that this person finished the tour (a fast path; the server keeps the real flag). */
export const tourStorageKey = (userId: string) => `motfried.tour.${userId}`;

/** The event the sidebar's «جولة تعريفية» button fires: it opens the chooser in components/shell/GuidedSetup. */
export const TOUR_OPEN_EVENT = 'motfried:tour';

/** Opens the sections tour itself (from the chooser, or the button when no guided setup applies), in its short form. */
export const TOUR_QUICK_EVENT = 'motfried:tour-quick';

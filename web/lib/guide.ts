/**
 * The guided setup: the first thing a new company owner sees after registering. Unlike the welcome tour (lib/tour.ts),
 * which explains every menu item, this walks through doing the real work, in order: a Setter account and its app, the
 * company's services and units, a first campaign with its leads sheet and results link, and adding leads, then a short
 * look at each menu section and the chat. Each step points at the real button or form (components/shell/GuidedSetup),
 * and the steps that ask for an action wait until it is done.
 *
 * Pure data, in the company's own words. «brief» is the one-line version used by the short replay from «جولة تعريفية».
 */
import type { GuideSignal } from './guide-signal';
import { g, withAl, type Terms } from './terms';

export interface GuideStep {
  id: string;
  /** The page this step happens on; the guide opens it when the person is elsewhere. */
  path?: string;
  /** What is lit: CSS selectors tried in order; the first that matches is used. None = a centred window. */
  target?: string[];
  /** Light every element the selector matches together (a whole menu section); otherwise only the first. */
  union?: boolean;
  icon: string;
  title: string;
  body: string;
  /** A practical note under the text: cases, limits, what to watch for. */
  tip?: string;
  /** Short numbered instructions (the Google Sheet sharing, for example). */
  list?: string[];
  /** The one-line instruction of the short replay. Steps without it are explanation only and are left out of it. */
  brief?: string;
  /**
   * When the step is done by itself: a click on the lit element, an event from the page (lib/guide-signal), an
   * element showing up, or reaching an address. Without it the person presses «التالي».
   */
  wait?: { click?: boolean; signal?: GuideSignal; appear?: string; path?: string };
  /** An action step the person may pass over (no e-mail service, no sheet yet…). */
  skippable?: boolean;
  /** Where passing over it leads: the steps that only follow from it are passed over too (no sheet: no columns to map). */
  skipTo?: string;
  /** Set on the «go to this page» window shown when the person is not yet where the next step happens. */
  go?: boolean;
}

/** The menu item that opens each page a step can live on. */
const NAV_FOR_PATH: Record<string, string> = { '/': 'overview', '/accounts': 'accounts', '/services': 'services', '/doctors': 'doctors', '/campaigns': 'campaigns', '/upload': 'upload' };

/**
 * The guide never changes the page by itself: when the next step lives on another page, the person is shown where to
 * press (the menu item, or «إنشاء حملة جديدة» for the campaign wizard) and goes there themselves. Null when they are
 * already on the right page.
 */
export function goStepFor(step: GuideStep, pathname: string, labelOf: (navId: string) => string | null): GuideStep | null {
  if (!step.path || step.path === pathname) return null;
  if (step.path === '/campaigns/new' && pathname === '/campaigns') {
    return {
      id: `go-${step.id}`,
      go: true,
      target: ['[data-guide="new-campaign"]'],
      icon: 'touch_app',
      title: 'افتح معالج الإنشاء',
      body: `اضغط زر «إنشاء حملة جديدة» لنتابع من خطوة «${step.title}».`,
      wait: { path: step.path },
    };
  }
  const navId = NAV_FOR_PATH[step.path === '/campaigns/new' ? '/campaigns' : step.path];
  if (!navId) return null;
  const label = labelOf(navId) ?? step.title;
  return {
    id: `go-${step.id}`,
    go: true,
    target: [`#nav [data-tour="${navId}"]`],
    icon: 'touch_app',
    title: `انتقل إلى صفحة «${label}»`,
    body: `الخطوة التالية في صفحة «${label}». اضغط عليها في القائمة الجانبية لنتابع.`,
    wait: { path: step.path === '/campaigns/new' ? '/campaigns' : step.path },
  };
}

/** The sidebar link of a page. */
const nav = (id: string) => [`#nav [data-tour="${id}"]`];
/** A whole menu section: its title and every link under it. */
const section = (title: string) => [`#nav [data-group-title="${title}"]`];

export function guideStepsFor(t: Terms, who: { name?: string; navIds: readonly string[]; groups: readonly string[] }): GuideStep[] {
  const first = who.name?.trim().split(/\s+/)[0];
  const has = (id: string) => who.navIds.includes(id);
  const unit = t.unit;
  const units = t.units;
  const newUnit = `${unit} ${g(unit, 'جديد', 'جديدة')}`;
  const svc = t.service;
  const svcs = t.services;
  const camp = t.campaign;
  const camps = t.campaigns;
  const rep = t.rep;

  const steps: GuideStep[] = [
    {
      id: 'welcome',
      icon: 'waving_hand',
      title: first ? `أهلًا ${first}، لنجهّز شركتك معًا` : 'أهلًا بك، لنجهّز شركتك معًا',
      body: `خلال دقائق ستنشئ حساب ${rep} وترسل له التطبيق، وتضيف ${svcs} و${units}، ثم تنشئ أول ${camp} وتربطها بشيت ${t.leads}. ستنفّذ كل خطوة بنفسك، ونحن نشير إليك أين تضغط.`,
      tip: 'يمكنك الضغط على «تخطّي الإعداد» في أي وقت، وإعادته لاحقًا من زر «جولة تعريفية» أسفل القائمة.',
    },
    {
      id: 'overview',
      path: '/',
      target: nav('overview'),
      icon: 'query_stats',
      title: 'نظرة عامة',
      body: `صفحتك الرئيسية: كم ${t.lead} دخل لكل ${unit} ولكل ${camp}، ثم ${t.bookings} و${t.visits} ومن بدأ ${t.plan}، ونتائج المكالمات بنسبها، وكل ما يحتاج إلى تدخّلك اليوم.`,
      tip: `اضغط على أي رقم لترى من عمل كم ولأي ${unit}، واضغط على اسم ${unit} لترى ${camps} الخاصة به. وستجد هنا رابط تحميل تطبيق الـ ${rep}، وما ينقص كل ${unit} لاستكمال تجهيزه.`,
    },
  ];

  if (has('accounts')) {
    steps.push(
      {
        id: 'accounts',
        path: '/accounts',
        target: nav('accounts'),
        icon: 'manage_accounts',
        title: 'الحسابات والصلاحيات',
        body: `هنا يُضاف فريقك. حساب الـ ${rep} يعمل من تطبيق الموبايل: يسحب ${t.leads} ويتصل بهم ويسجّل نتيجة كل مكالمة، وأنت تتابعه من هذه اللوحة.`,
      },
      {
        id: 'new-account',
        path: '/accounts',
        target: ['#add-user-btn', '#add-rep-btn'],
        icon: 'person_add',
        title: 'أنشئ أول حساب',
        body: `اضغط «حساب جديد» لإضافة أول ${rep}.`,
        brief: `اضغط «حساب جديد».`,
        wait: { click: true },
      },
      {
        id: 'account-form',
        path: '/accounts',
        target: ['.modal-backdrop .modal'],
        icon: 'badge',
        title: `بيانات حساب الـ ${rep}`,
        body: `اكتب اسم الموظف، واختر الصلاحية «${rep}». رقم الهاتف هو ما يدخل به إلى التطبيق مع كلمة المرور، والبريد الإلكتروني يصله عليه رابط تحميل التطبيق.`,
        tip: `حساب «ميديا باير» واحد فقط للشركة، ويرى لوحة الإعلانات وحدها. يمكنك تعديل أي بيانات لاحقًا من زر «تعديل» في صف الموظف.`,
        brief: `أدخل البيانات، واختر «${rep}»، ثم «إنشاء».`,
        wait: { signal: 'setter-created' },
      },
      {
        id: 'send-app',
        path: '/accounts',
        target: ['.modal-backdrop .modal', '[data-guide="send-app"]'],
        icon: 'send_to_mobile',
        title: 'أرسل التطبيق',
        body: `أرسل رابط تحميل التطبيق إلى بريد الـ ${rep}: يفتح الرسالة من موبايل Android، ويضغط «تحميل التطبيق»، ثم يدخل برقم هاتفه وكلمة المرور.`,
        tip: 'يرتبط كل حساب بهاتف واحد. إذا غيّر الموظف هاتفه فاضغط «إلغاء ربط الهاتف» من صفّه.',
        brief: 'اضغط «أرسل التطبيق».',
        wait: { signal: 'app-sent' },
        skippable: true,
      },
    );
  }

  if (has('services')) {
    steps.push({
      id: 'services',
      path: '/services',
      target: ['#services-section'],
      icon: 'tune',
      title: svcs,
      body: `${svcs} هي ما تُعلن عنه وتبيعه. تختار ${g(svc, 'واحدًا', 'واحدة')} منها لكل ${camp}، ويختارها الـ ${rep} عند ${withAl(t.booking)}، فتظهر النتائج لكل ${svc} على حدة.`,
      tip: `أضفنا لك ${svcs} جاهزة حسب مجالك. اكتب اسمًا واضغط «إضافة» لإضافة غيرها، أو أوقف ما لا تحتاج إليه.`,
    });
  }

  if (has('doctors')) {
    steps.push(
      {
        id: 'units',
        path: '/doctors',
        target: nav('doctors'),
        icon: 'stethoscope',
        title: units,
        body: `${units} هم من تُعلن لهم وتستقبل ${t.bookings} نيابة عنهم. لكل ${unit} بياناته ورسائله الجاهزة وصفحة نتائجه الخاصة.`,
      },
      {
        id: 'new-unit',
        path: '/doctors',
        target: ['[data-guide="add-unit"]'],
        icon: 'add_circle',
        title: `أضف ${newUnit}`,
        body: `اضغط «${newUnit}» لإضافة أول ${unit}.`,
        brief: `اضغط «${newUnit}».`,
        wait: { click: true },
      },
      {
        id: 'unit-form',
        path: '/doctors',
        target: ['.modal-backdrop .modal'],
        icon: 'edit_note',
        title: `بيانات ${withAl(unit)}`,
        body: `الاسم كما يظهر في ${t.campaigns} والتقارير، ثم التخصص، ورقم الهاتف، ورقم الواتساب الذي يتواصل عليه الـ ${rep} معه.`,
        tip: `الاسم وحده مطلوب. باقي البيانات من خبرة ووصف وعنوان تكملها من صفحة ${withAl(unit)} بعد الإضافة.`,
        brief: 'أدخل البيانات ثم «إضافة».',
        wait: { signal: 'unit-created' },
      },
      {
        id: 'unit-done',
        path: '/doctors',
        target: ['.dl-grid'],
        icon: 'task_alt',
        title: `أُضيف ${withAl(unit)}`,
        body: `يظهر ${withAl(unit)} الآن في قائمة ${t.campaigns}، ويختاره الـ ${rep} عند ${withAl(t.booking)} إن كان في ${withAl(camp)} أكثر من ${unit}. افتح بطاقته لاحقًا لإكمال بياناته وضبط رسائله وإنشاء رابط نتائجه.`,
      },
    );
  }

  if (has('campaigns')) {
    steps.push(
      {
        id: 'campaigns',
        path: '/campaigns',
        target: nav('campaigns'),
        icon: 'ads_click',
        title: camps,
        body: `${withAl(camp)} تجمع إعلانًا واحدًا: ${withAl(svc)} التي يعلن عنها، و${units}، ورسائل الواتساب، ومصدر ${t.leads}، ورابط تسجيل ${t.leads}، ورابط النتائج. اضغط «${camps}».`,
        brief: `افتح «${camps}».`,
        wait: { click: true, path: '/campaigns' },
      },
      {
        id: 'new-campaign',
        path: '/campaigns',
        target: ['[data-guide="new-campaign"]'],
        icon: 'add_circle',
        title: `أنشئ أول ${camp}`,
        body: `يفتح هذا الزر معالج الإنشاء: ست خطوات قصيرة تنتهي بـ${camp} جاهزة تسحب ${t.leads} وحدها. اضغطه الآن.`,
        brief: `اضغط «إنشاء ${camp} جديدة».`,
        wait: { click: true, path: '/campaigns/new' },
      },
      {
        id: 'cw-steps',
        path: '/campaigns/new',
        target: ['.cw-steps'],
        icon: 'linear_scale',
        title: 'ست خطوات',
        body: `البيانات، ثم ${units}، ثم الرسائل، ثم الـ ${rep}، ثم مصدر ${t.leads}، ثم الروابط: رابط تسجيل ${t.leads} ورابط النتائج. يمكنك الرجوع لأي خطوة بالضغط على رقمها.`,
      },
      {
        id: 'cw-basics',
        path: '/campaigns/new',
        target: ['[data-cw-step="basics"]'],
        icon: 'edit',
        title: `بيانات ${withAl(camp)}`,
        body: `اكتب اسمًا يميّز ${withAl(camp)} في التقارير، مثل الخدمة والشهر. ثم اختر ${withAl(svc)} التي تُعلن عنها، واضغط «إنشاء ${withAl(camp)} ومتابعة».`,
        tip: `إن لم تجد ${withAl(svc)} في القائمة فاختر «${svc} أخرى…» واكتب اسمها، فتُضاف إلى ${svcs} تلقائيًا. اختيار ${withAl(svc)} مطلوب للمتابعة.`,
        brief: `اكتب الاسم واختر ${withAl(svc)}، ثم «إنشاء ${withAl(camp)} ومتابعة».`,
        wait: { appear: '[data-cw-step="doctors"]' },
      },
      {
        id: 'cw-units',
        path: '/campaigns/new',
        target: ['[data-cw-step="doctors"]'],
        icon: 'groups',
        title: `${units} في ${withAl(camp)}`,
        body: `حدّد من يستقبل ${t.bookings} هذه ${withAl(camp)}: اختر «جميع ${units}» ليشمل كل ${unit} نشط الآن وكل ${unit} تضيفه لاحقًا، أو اختر ${units} بعينهم.`,
        tip: `إذا ضمّت ${withAl(camp)} أكثر من ${unit}، يختار موظف الـ ${rep} ${withAl(unit)} المناسب عند تسجيل ${withAl(t.booking)} وفق رغبة العميل.`,
        brief: `اختر من يستقبل ${t.bookings} ${withAl(camp)}، ثم اضغط «حفظ ومتابعة».`,
        wait: { appear: '[data-cw-step="messages"]' },
      },
      {
        id: 'cw-messages',
        path: '/campaigns/new',
        target: ['[data-cw-step="messages"]'],
        icon: 'chat',
        title: 'رسائل الواتساب',
        body: `الرسائل الجاهزة التي يرسلها الـ ${rep} للعميل بضغطة. انسخها من ${camp} أو ${unit} موجود، أو اكتبها، وأدرج المتغيرات مثل اسم العميل لتُملأ تلقائيًا.`,
        tip: `إن كان في ${withAl(camp)} أكثر من ${unit} تظهر فوق الرسائل علامة تبويب لكل ${unit}: اكتب فيها رسائل خاصة به إن أراد، وإلا يستخدم الرسائل العامة. والخطوة كلها اختيارية: يمكنك المتابعة دون رسائل وإضافتها لاحقًا.`,
        brief: 'أضف الرسائل أو تابع، ثم «حفظ ومتابعة».',
        wait: { appear: '[data-cw-step="setters"]' },
      },
      {
        id: 'cw-setters',
        path: '/campaigns/new',
        target: ['[data-cw-step="setters"]'],
        icon: 'support_agent',
        title: `الـ ${rep}`,
        body: `حدّد من يسحب ${t.leads} هذه ${withAl(camp)} من التطبيق. الـ ${rep} غير المحدد لا يرى ${t.leads}ها.`,
        tip: `اختيارية أيضًا: يمكنك التخطي والربط لاحقًا من صفحة «التوزيع والربط». لكل ${rep} ثلاثة مصادر على الأكثر.`,
        brief: `اختر الـ ${rep}، ثم «حفظ ومتابعة».`,
        wait: { appear: '[data-cw-step="leads"]' },
      },
      {
        id: 'cw-source',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-seg'],
        icon: 'table_view',
        title: `مصدر ${t.leads}`,
        body: `طريقتان: رابط Google Sheet يُسحب منه كل جديد تلقائيًا كل فترة تحددها، أو رفع ملف Excel أو CSV مرة واحدة.`,
        tip: 'في الحالتين يجب أن يكون الصف الأول عناوين الأعمدة.',
      },
      {
        id: 'cw-sheet-link',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-url'],
        icon: 'link',
        title: 'اجعل الشيت متاحًا ثم الصق رابطه',
        body: 'افتح الشيت في Google Sheets ثم:',
        list: [
          'اضغط زر «مشاركة» (Share) أعلى الصفحة.',
          'تحت «الوصول العام» اختر «أي شخص لديه الرابط».',
          'اترك الدور «عارض» (Viewer)؛ القراءة وحدها تكفي.',
          'اضغط «نسخ الرابط» ثم «تم».',
          'الصق الرابط في هذا الحقل واضغط «قراءة الأعمدة».',
        ],
        tip: 'إن ظهر خطأ في القراءة فالغالب أن الشيت ما زال مقيّدًا: راجع خطوة «أي شخص لديه الرابط».',
        brief: 'شارك الشيت «لأي شخص لديه الرابط»، والصق الرابط، ثم «قراءة الأعمدة».',
        wait: { appear: '[data-cw-step="leads"] .cw-map' },
        skippable: true,
        skipTo: 'cw-to-link', // no sheet now: nothing to map, review or pull
      },
      {
        id: 'cw-columns',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-map'],
        icon: 'view_column',
        title: 'اربط الأعمدة',
        body: 'لكل خانة اختر العمود المقابل في الشيت: الجوال (مطلوب)، والاسم، وجوال آخر، واسم آخر، ورقم الواتساب إن كان مختلفًا. عمود «أمثلة من الشيت» يعرض قيمًا حقيقية لتتأكد من اختيارك.',
        tip: 'اختر «غير موجود» لأي خانة ليس لها عمود. ثم اضغط «معاينة».',
        brief: 'اختر عمود كل خانة، ثم «معاينة».',
        wait: { appear: '[data-cw-step="leads"] .cw-review' },
      },
      {
        id: 'cw-review',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-review'],
        icon: 'fact_check',
        title: 'راجع قبل الإضافة',
        body: `«سيُضاف» عدد ${t.leads} الجديدة، و«مكرر» أرقام موجودة من قبل فلا تُضاف مرتين، و«رقم غير صحيح» صفوف رقمها ناقص أو خاطئ فتُترك.`,
      },
      {
        id: 'cw-pull',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-interval, [data-cw-step="leads"] .cw-pull', '[data-cw-step="leads"] .up-actions'],
        union: true,
        icon: 'download',
        title: 'اربط واسحب',
        body: `اختر كل كم يُسحب الجديد من الشيت تلقائيًا، ثم اضغط «ربط الشيت وسحب ${t.leads} الآن».`,
        tip: `كل صف جديد في الشيت يصل إلى ${withAl(camp)} في الموعد التالي دون أن تفعل شيئًا.`,
        brief: `اختر مدة السحب، ثم «ربط الشيت وسحب ${t.leads} الآن».`,
        wait: { signal: 'sheet-linked' },
        skippable: true,
        skipTo: 'cw-to-link',
      },
      {
        id: 'cw-to-link',
        path: '/campaigns/new',
        target: ['[data-cw-step="leads"] .cw-btn-main'],
        icon: 'arrow_back',
        title: 'الخطوة الأخيرة',
        body: `اضغط «متابعة» للانتقال إلى الروابط: رابط تسجيل ${t.leads} ورابط النتائج.`,
        brief: 'اضغط «متابعة».',
        wait: { appear: '[data-cw-step="link"]' },
      },
      {
        id: 'cw-form-link',
        path: '/campaigns/new',
        target: ['[data-cw-step="link"] [data-guide="form-link"]'],
        icon: 'how_to_reg',
        title: `رابط تسجيل ${t.leads}`,
        body: `رابط تضعه في الإعلان أو ترسله لأي شخص: يكتب اسمه ورقم هاتفه ورقم الواتساب، وعند الإرسال يُضاف ${t.lead} جديد إلى هذه ${withAl(camp)} مباشرة، ويسحبه الـ ${rep} من التطبيق.`,
        tip: `الرقم المسجّل من قبل لا يُضاف مرتين. ويمكنك إيقاف الرابط عند انتهاء الإعلان، أو إنشاء رابط جديد فيتوقف القديم فورًا.`,
        brief: 'اضغط «إنشاء رابط التسجيل».',
        wait: { signal: 'form-created' },
        skippable: true,
      },
      {
        id: 'cw-form-copy',
        path: '/campaigns/new',
        target: ['[data-cw-step="link"] [data-guide="form-link"] .cw-link-box'],
        icon: 'content_copy',
        title: 'انسخ الرابط وجرّبه',
        body: `اضغط «نسخ الرابط» لإرساله، أو «فتح صفحة التسجيل» وسجّل برقم تجريبي لترى ${withAl(t.lead)} يظهر في ${withAl(camp)}.`,
        tip: `تجد زر «نسخ رابط التسجيل» أيضًا بجانب ${withAl(camp)} في صفحة ${camps}.`,
      },
      {
        id: 'cw-portal',
        path: '/campaigns/new',
        target: ['[data-cw-step="link"] [data-guide="portal-box"]'],
        icon: 'key',
        title: 'رابط النتائج',
        body: `رابط محمي بكلمة مرور يعرض أرقام ${withAl(camp)} من بدايتها: ${t.leads} والتواصل و${t.bookings} والحضور، دون أسماء العملاء أو أرقامهم. ترسله لصاحب الإعلان أو ${withAl(unit)}.`,
        tip: 'اكتب كلمة مرور أو اضغط «توليد كلمة مرور»، ثم «إنشاء رابط النتائج».',
        brief: 'اضغط «إنشاء رابط النتائج».',
        wait: { signal: 'portal-created' },
        skippable: true,
      },
      {
        id: 'cw-portal-open',
        path: '/campaigns/new',
        target: ['[data-cw-step="link"] [data-guide="portal-box"].cw-link-box'],
        icon: 'open_in_new',
        title: 'جرّب الرابط بنفسك',
        body: 'انسخ كلمة المرور من «نسخ كلمة المرور»، ثم اضغط «فتح صفحة النتائج» وأدخلها لترى ما يراه صاحب الرابط.',
        tip: 'كلمة المرور لا تظهر مرة أخرى بعد مغادرة الصفحة؛ يمكنك تغييرها لاحقًا متى شئت.',
      },
      {
        id: 'cw-finish',
        path: '/campaigns/new',
        target: ['[data-cw-step="link"] .cw-btn-main'],
        icon: 'save',
        title: 'احفظ',
        body: `اضغط «إنهاء وحفظ ${withAl(camp)}» لحفظ كل ما أدخلته.`,
        brief: `اضغط «إنهاء وحفظ ${withAl(camp)}».`,
        wait: { signal: 'campaign-saved' },
      },
      {
        id: 'manage',
        path: '/campaigns',
        target: ['[data-guide="manage-campaign"]'],
        icon: 'settings',
        title: `إدارة ${withAl(camp)}`,
        body: `يفتح «إدارة» المعالج نفسه لتعديل أي خطوة: الاسم، أو ${units}، أو الرسائل (العامة أو الخاصة بكل ${unit})، أو الشيت، أو رابط التسجيل ورابط النتائج.`,
        tip: `بعد أي تعديل انتقل إلى الخطوة السادسة واضغط «إنهاء وحفظ ${withAl(camp)}» حتى تظهر التغييرات.`,
      },
    );
  }

  if (has('upload') && has('campaigns')) {
    steps.push(
      {
        id: 'add-leads',
        path: '/campaigns',
        target: ['[data-guide="add-leads"]'],
        icon: 'upload_file',
        title: `أضف ${t.leads}`,
        body: `«إضافة ليدز» يرفع شيتًا آخر على ${withAl(camp)} نفسها في أي وقت. اضغطه.`,
        brief: '«إضافة ليدز».',
        wait: { click: true, path: '/upload' },
      },
      {
        id: 'upload',
        path: '/upload',
        target: ['[data-guide="upload-campaign"]'],
        icon: 'database',
        title: 'رفع الشيتات',
        body: `صفحة رفع ${t.leads}: اختر ${withAl(camp)}، ثم ارفع ملفًا أو الصق رابط شيت، واربط الأعمدة، ثم أكّد.`,
        tip: `في قائمة ${withAl(camp)} خيار «ليدز عامة»: يرفع ${t.leads} دون ربطها بـ${camp}، ويُحدَّد ${withAl(unit)} عند ${withAl(t.booking)}، ويمكن ربطها بـ${camp} لاحقًا.`,
      },
    );
  }

  const sections: [string, string, string][] = [
    ['main', 'نظرة عامة', 'ملخص يومك وأرقام الفريق، ورابط تحميل التطبيق.'],
    ['العمل اليومي', 'العمل اليومي', `ما يحدث كل يوم: ${t.clients}، والمتابعة اليومية، و${t.bookings} والتذكيرات، و${t.followups} والمتأخرة منها، و${t.plan} (تصفيتها بـ${withAl(unit)} و${withAl(camp)} والبحث باسم العميل أو رقمه)، وسجل المكالمات.`],
    ['الفريق', 'الفريق', `أداء كل ${rep}، و«رقابة الفريق» لسرعة أول مكالمة وكل تقصير في المتابعة، وتحليلات المكالمات، وربط الموظفين بـ${camps} من «التوزيع والربط»، والتوزيع اليدوي، والحضور والأهداف.`],
    ['البيانات', 'البيانات', `رفع الشيتات، و${units}، و${camps}، وتقارير ${units} وصفحاتهم، ولوحة الميديا.`],
    ['المالية', 'المالية', `«حسابات الموظفين»: ${t.cases} كل موظف في الشهر، ومن بدأ ${t.plan} ومن دُفع بونصه، مع تصفية ${t.cases} ب${withAl(t.place)} والـ ${rep} العاملين معه.`],
    ['الإعدادات', 'الإعدادات', `${svcs}، ونصوص الرسائل، والحسابات، وإعدادات الشركة ومصطلحاتها، وسياسة المكالمات وساعات العمل، وحالات العملاء، والاشتراك.`],
  ];
  for (const [key, title, body] of sections) {
    if (key !== 'main' && !who.groups.includes(key)) continue;
    steps.push({ id: `section-${key}`, target: section(key), union: true, icon: 'menu', title: `قسم «${title}»`, body });
  }

  steps.push(
    {
      id: 'chat',
      target: ['.chat-fab'],
      icon: 'forum',
      title: 'المحادثات',
      body: 'اضغط زر المحادثة.',
      brief: 'اضغط زر المحادثة.',
      wait: { click: true },
      skippable: true,
    },
    {
      id: 'chat-open',
      target: ['.chat-window'],
      icon: 'support_agent',
      title: 'الدعم وفريقك في مكان واحد',
      body: 'تحدّث مع الدعم الفني في أي وقت، أو ابدأ محادثة مع أي موظف في شركتك من «محادثة مع موظف».',
    },
    {
      id: 'done',
      icon: 'rocket_launch',
      title: 'شركتك جاهزة',
      body: `أصبح لديك ${rep}، و${unit}، و${camp} تسحب ${t.leads}. عندما يدخل الـ ${rep} التطبيق ويضغط «استلام» تبدأ المكالمات، وتظهر النتائج في «نظرة عامة».`,
      tip: 'يمكنك إعادة هذا الإعداد أو جولة الأقسام في أي وقت من زر «جولة تعريفية» أسفل القائمة.',
      brief: 'انتهت الخطوات.',
    },
  );
  return steps;
}

/** The short replay: only the steps that ask for something, with their one line each. */
export function briefSteps(steps: GuideStep[]): GuideStep[] {
  return steps.filter((s) => s.brief).map((s) => ({ ...s, body: s.brief!, tip: undefined, list: undefined }));
}

/** Where the browser keeps the guide's place, so a reload or a full page load continues from the same step. */
export const guideStorageKey = (userId: string) => `motfried.guide.${userId}`;


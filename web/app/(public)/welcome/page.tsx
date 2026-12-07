import type { Metadata } from 'next';
import Link from 'next/link';
import '../../../components/landing/landing.css';
import { BrandMark } from '../../../components/landing/BrandMark';
import { NAME_VARIANTS, SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from '../../../lib/seo';

/** The CRM's own address: the homepage is also served at motafaredcrm.com (the landing service), so its links go there. */
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://app.motafaredcrm.com').replace(/\/+$/, '');

/** Served at the site's own address (/) to visitors without a session; middleware rewrites / here. */
export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: '/' },
};

const FEATURES = [
  { icon: 'contacts', title: 'إدارة العملاء والفرص البيعية', body: 'اجمع بيانات عملائك في مكان واحد، وتابع كل فرصة من أول تواصل حتى إتمام البيع.' },
  { icon: 'trending_up', title: 'تنظيم المبيعات', body: 'تابع مراحل البيع، واعرف موقف كل عميل والخطوة التالية لتحويله إلى عميل فعلي.' },
  { icon: 'groups', title: 'إدارة الفريق والمهام', body: 'وزّع المهام، وحدد المسؤوليات، وتابع إنجازات فريقك بكل سهولة.' },
  { icon: 'event_repeat', title: 'تنظيم متابعة العملاء', body: 'حافظ على التواصل المستمر مع عملائك، وتأكد من عدم تفويت أي فرصة بسبب تأخر المتابعة.' },
  { icon: 'insights', title: 'تحليل الأداء والتقارير', body: 'احصل على رؤية واضحة لأداء فريقك ومبيعاتك، واتخذ قراراتك بناءً على بيانات دقيقة.' },
  { icon: 'campaign', title: 'إدارة التسويق والحملات', body: 'تابع نتائج حملاتك التسويقية، واعرف مصادر العملاء الأكثر فاعلية، واربط جهود التسويق بنتائج المبيعات.' },
];

const AUDIENCES = ['العيادات ومراكز التجميل', 'شركات العقارات', 'المطابخ والأثاث', 'مراكز الاتصال وفرق المبيعات', 'وكالات التسويق'];

const STEPS = [
  { title: 'سجّل شركتك', body: 'اختر مجال عملك، فيجهّز النظام الكلمات والحالات المناسبة له. التجربة مجانية 7 أيام.' },
  { title: 'أضف حملتك وفريقك', body: 'اربط ملف الحملة، وأنشئ حسابات موظفي الاتصال، وحمّلهم التطبيق برابط واحد.' },
  { title: 'ابدأ الاتصال والمتابعة', body: 'يصل العملاء إلى فريقك، وتتابع النتائج والتسجيلات والتقارير من لوحتك.' },
];

const FAQ = [
  { q: 'ما هو متفرّد؟', a: 'متفرّد (Motafared) نظام CRM عربي على الإنترنت لإدارة العملاء المحتملين القادمين من الإعلانات، وتوزيعهم على فريق الاتصال، ومتابعة كل مكالمة ونتيجتها حتى الحجز.' },
  { q: 'كيف يُكتب اسم متفرّد بالإنجليزية؟', a: 'يُكتب Motafared، ويجده البعض بالبحث عن «Motafared CRM» أو «متفرد CRM». العنوان الرسمي للنظام هو motafaredcrm.com.' },
  { q: 'هل أحتاج إلى أرقام إنترنت أو خطوط VoIP؟', a: 'لا. يتصل موظف الاتصال من شريحة هاتفه العادية عبر تطبيق Call Center، ويرفع التطبيق تسجيل المكالمة تلقائيًا.' },
  { q: 'هل يناسب نشاطًا غير العيادات؟', a: 'نعم. تختار مجالك عند التسجيل، ويمكنك تغيير كل الكلمات وحالات العملاء من الإعدادات لتناسب نشاطك.' },
  { q: 'هل توجد تجربة مجانية؟', a: 'نعم، تبدأ كل شركة جديدة بتجربة مجانية لمدة 7 أيام، ثم تختار الباقة المناسبة لحجم فريقك.' },
  { q: 'هل بيانات شركتي منفصلة عن غيرها؟', a: 'نعم. بيانات كل شركة معزولة عن غيرها، وتسجيلات المكالمات محفوظة في مساحة تخزين خاصة لا تُفتح إلا بروابط مؤقتة لأصحاب الصلاحية.' },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#org`,
      name: 'متفرّد',
      alternateName: NAME_VARIANTS,
      url: SITE_URL,
      logo: `${SITE_URL}/brand/logo-1024.png`,
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: SITE_URL,
      name: 'متفرّد CRM',
      alternateName: NAME_VARIANTS,
      inLanguage: 'ar',
      publisher: { '@id': `${SITE_URL}/#org` },
    },
    {
      '@type': 'SoftwareApplication',
      name: 'متفرّد CRM',
      alternateName: NAME_VARIANTS,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Android',
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: 'ar',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EGP', description: 'تجربة مجانية لمدة 7 أيام' },
      publisher: { '@id': `${SITE_URL}/#org` },
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ],
};

export default function WelcomePage() {
  return (
    <div className="landing">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <header className="landing-bar">
        <Link href="/" className="landing-logo" aria-label="متفرّد — الصفحة الرئيسية">
          <img src="/brand/logo-mark.svg" alt="" width={40} height={40} />
          <span>متفرّد</span>
        </Link>
        <nav aria-label="أقسام الصفحة" className="landing-nav">
          <a href="#features">المزايا</a>
          <a href="#how">طريقة البدء</a>
          <a href="#faq">الأسئلة الشائعة</a>
        </nav>
        <div className="landing-bar-actions">
          <a href={`${APP_URL}/login`} className="landing-link">تسجيل الدخول</a>
          <a href={`${APP_URL}/register`} className="btn primary">ابدأ التجربة المجانية</a>
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-hero-text">
            <h1>
              متفرّد
              <span>نظام CRM عربي لإدارة العملاء المحتملين وفرق المكالمات</span>
            </h1>
            <p>منصة متكاملة لإدارة أعمالك وتنظيم عمليات التسويق والمبيعات بكفاءة. تابع حملاتك وعملاءك، نظّم فريقك، وأدر مهامك من مكان واحد — مع رؤية واضحة لأداء أعمالك تساعدك على اتخاذ قرارات أفضل وتحقيق نمو مستمر.</p>
            <div className="landing-cta">
              <a href={`${APP_URL}/register`} className="btn primary">ابدأ تجربة مجانية لمدة 7 أيام</a>
              <a href={`${APP_URL}/login`} className="btn">لديّ حساب بالفعل</a>
            </div>
            <p className="landing-note">دون بطاقة دفع، ويعمل على الكمبيوتر وهواتف أندرويد.</p>
          </div>
          <div className="landing-hero-art">
            <BrandMark />
          </div>
        </section>

        <section id="features" className="landing-section" aria-labelledby="features-title">
          <h2 id="features-title">ما الذي يقدمه متفرّد لفريقك؟</h2>
          <div className="landing-features">
            {FEATURES.map((f) => (
              <article key={f.title} className="landing-feature">
                <span className="material-symbols-outlined" aria-hidden="true">{f.icon}</span>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section landing-audience" aria-labelledby="audience-title">
          <h2 id="audience-title">لمن صُمّم متفرّد</h2>
          <p>لكل نشاط يأتيه العملاء من الإعلانات ويتابعهم فريق اتصال حتى الحجز أو البيع:</p>
          <ul>
            {AUDIENCES.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </section>

        <section id="how" className="landing-section" aria-labelledby="how-title">
          <h2 id="how-title">ابدأ في ثلاث خطوات</h2>
          <ol className="landing-steps">
            {STEPS.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="faq" className="landing-section" aria-labelledby="faq-title">
          <h2 id="faq-title">الأسئلة الشائعة</h2>
          <div className="landing-faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="landing-final" aria-labelledby="final-title">
          <h2 id="final-title">جرّب متفرّد مع فريقك هذا الأسبوع</h2>
          <p>أنشئ حساب شركتك في دقيقتين، والتجربة مجانية لمدة 7 أيام.</p>
          <a href={`${APP_URL}/register`} className="btn">سجّل شركتك الآن</a>
        </section>
      </main>

      <footer className="landing-foot">
        <span>© {new Date().getFullYear()} متفرّد (Motafared) — نظام إدارة العملاء المحتملين ومراكز الاتصال</span>
        <nav aria-label="روابط">
          <a href={`${APP_URL}/privacy`}>سياسة الخصوصية</a>
          <a href={`${APP_URL}/login`}>تسجيل الدخول</a>
          <a href={`${APP_URL}/register`}>تسجيل شركة جديدة</a>
        </nav>
      </footer>
    </div>
  );
}

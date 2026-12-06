import Link from 'next/link';
import './privacy.css';

export const metadata = { title: 'سياسة الخصوصية | Privacy Policy - متفرّد Motafared', alternates: { canonical: '/privacy' } };

/** Public privacy policy: linked from the sign-in page and required by Google for the app that sends Motafared's email. */
export default function PrivacyPage() {
  return (
    <main className="legal" dir="rtl">
      <header className="legal-head">
        <Link href="/login" className="legal-brand">متفرّد</Link>
        <h1>سياسة الخصوصية</h1>
        <p className="legal-date">آخر تحديث: 21 نوفمبر 2026</p>
      </header>

      <section>
        <h2>من نحن</h2>
        <p>متفرّد (Motafared) منصة لإدارة العملاء المحتملين وفرق الاتصال والحجوزات، تستخدمها الشركات المشتركة لإدارة عملها.</p>
      </section>

      <section>
        <h2>البيانات التي نجمعها</h2>
        <ul>
          <li>بيانات الحساب: الاسم والبريد الإلكتروني ورقم الهاتف وكلمة المرور (محفوظة مشفّرة).</li>
          <li>بيانات الشركة التي يرفعها المشترك: العملاء المحتملون ونتائج المكالمات والحجوزات والمتابعات.</li>
          <li>تسجيلات المكالمات التي يرفعها تطبيق موظف الاتصال، وسجل المكالمات المرتبط بالعمل.</li>
          <li>بيانات تقنية لازمة للتشغيل والأمان، مثل وقت الدخول وعنوان IP.</li>
        </ul>
      </section>

      <section>
        <h2>كيف نستخدم البيانات</h2>
        <ul>
          <li>تشغيل الخدمة للشركة المشتركة وعرض بياناتها لأصحاب الصلاحية فيها فقط.</li>
          <li>إرسال رسائل الخدمة بالبريد: رمز الدخول، وتأكيد البريد، وإعادة تعيين كلمة المرور.</li>
          <li>الأمان ومنع إساءة الاستخدام.</li>
        </ul>
        <p>لا نبيع البيانات، ولا نشاركها مع أي طرف لأغراض إعلانية. بيانات كل شركة معزولة عن غيرها.</p>
      </section>

      <section>
        <h2>البريد الإلكتروني وGoogle</h2>
        <p>
          ترسل المنصة رسائل الخدمة من حساب Gmail خاص بها عبر Gmail API، بصلاحية الإرسال فقط (<span dir="ltr">gmail.send</span>).
          لا تقرأ المنصة أي رسائل ولا تصل إلى صندوق بريد أي مستخدم. استخدام البيانات المستلمة من Google APIs يلتزم بـ
          {' '}<a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">سياسة بيانات مستخدمي خدمات Google API</a>،
          بما فيها متطلبات الاستخدام المحدود.
        </p>
      </section>

      <section>
        <h2>الاحتفاظ والحذف</h2>
        <p>نحتفظ بالبيانات طوال مدة اشتراك الشركة. يمكن للشركة طلب حذف حسابها وبياناتها في أي وقت، فتُحذف من أنظمتنا.</p>
      </section>

      <section>
        <h2>التواصل</h2>
        <p>لأي سؤال عن الخصوصية أو لطلب حذف البيانات: <a href="mailto:leadtodoctor@gmail.com" dir="ltr">leadtodoctor@gmail.com</a></p>
      </section>

      <section className="legal-en" dir="ltr" lang="en">
        <h2>Privacy Policy (English)</h2>
        <p>Motafared is a lead, call-center and booking management platform used by subscribing companies.</p>
        <p><b>Data we collect:</b> account details (name, email, phone, hashed password); the business data a subscriber uploads (leads, call outcomes, bookings, follow-ups); call recordings uploaded by the subscriber's call-center app; technical data needed for operation and security (sign-in times, IP address).</p>
        <p><b>How we use it:</b> to run the service for the subscribing company, visible only to its authorised users; to send service emails (sign-in codes, email confirmation, password reset); for security. We do not sell data or share it for advertising. Each company's data is isolated from every other company.</p>
        <p><b>Google user data:</b> Motafared sends its service emails from its own Gmail account through the Gmail API with the send-only scope (gmail.send). It never reads messages or accesses any user's mailbox. Motafared's use of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
        <p><b>Retention and deletion:</b> data is kept while the company's subscription is active; a company may ask for its account and data to be deleted at any time.</p>
        <p><b>Contact:</b> <a href="mailto:leadtodoctor@gmail.com">leadtodoctor@gmail.com</a></p>
      </section>
    </main>
  );
}

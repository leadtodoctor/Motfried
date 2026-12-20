'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { buildChanges, fromProfile } from '../../lib/company-settings';
import { TERM_KEYS, withAl, type FeatureKey, type TermKey, type Terms } from '../../lib/terms';
import type { CompanyProfileDetails, IndustryTemplate } from '../../lib/types';
import { useToasts } from '../ui/useToasts';
import { Select } from '../ui/Select';
import { NavIconsSection } from './NavIconsSection';

type TermRow = { label: string; hint?: string; one: TermKey; many?: TermKey };

/**
 * Everything a company can rename, grouped as the original dashboard uses it. The stored values (statuses,
 * outcomes) never change: only the word every screen, export and the Setter app shows.
 */
const TERM_GROUPS: { title: string; hint: string; single?: boolean; rows: TermRow[] }[] = [
  {
    title: 'الكيانات',
    hint: 'أسماء الأشياء التي يدور حولها العمل.',
    rows: [
      { label: 'الجهة', hint: 'التي تتبعها الليدز والحملات: دكتور، فرع، مشروع…', one: 'unit', many: 'units' },
      { label: 'مقر الجهة', hint: 'عيادة، معرض، فرع…', one: 'place', many: 'places' },
      { label: 'الحملة', one: 'campaign', many: 'campaigns' },
      { label: 'الليد', hint: 'العميل المحتمل القادم من الإعلان', one: 'lead', many: 'leads' },
      { label: 'العميل', one: 'client', many: 'clients' },
      { label: 'الحالة', hint: 'العميل الذي حجز: حالة، صفقة…', one: 'case', many: 'cases' },
      { label: 'الخدمة', hint: 'ما تقدّمه الشركة: خدمة، منتج، وحدة…', one: 'service', many: 'services' },
      { label: 'الحجز', hint: 'الموعد الذي يحضر فيه العميل', one: 'booking', many: 'bookings' },
      { label: 'الزيارة', hint: 'ما يحدث في الموعد: كشف، معاينة، زيارة…', one: 'visit', many: 'visits' },
      { label: 'المتابعة', one: 'followup', many: 'followups' },
      { label: 'مكالمة التذكير', hint: 'المكالمة قبل موعد الحجز', one: 'reminder' },
      { label: 'المخزون', hint: 'الليدز التي لم يسحبها أحد بعد', one: 'pool' },
      { label: 'متابعة ما بعد الحجز', hint: 'في العيادات: الخطة العلاجية', one: 'plan' },
    ],
  },
  {
    title: 'الأدوار',
    hint: 'أسماء الأشخاص في الشركة.',
    rows: [
      { label: 'Call Center', one: 'rep', many: 'reps' },
      { label: 'رئيس الفريق', one: 'team_lead' },
      { label: 'الميديا باير', one: 'media_buyer' },
    ],
  },
  {
    title: 'حالات الليد',
    // one place for each name: the call-result statuses (مهتم، لم يرد، غير مهتم…) are named on «حالات العملاء»
    // (settings/lead-statuses), and that name reaches the Setter's buttons, the badge beside the lead and the reports
    hint: 'الحالات التي يضعها النظام نفسه. أسماء حالات نتيجة المكالمة (مهتم، لم يرد، متابعة، غير مهتم، تعذّر الوصول) تتغير من صفحة «حالات العملاء» فقط، وتظهر بنفس الاسم على الزرار وعلى شارة الليد وفي التقارير.',
    single: true,
    rows: [
      { label: 'جديد', one: 'status_new' },
      { label: 'تم الحجز', one: 'status_booked' },
      { label: 'العميل حضر', hint: 'تم الكشف، تمت المعاينة…', one: 'status_examined' },
      { label: 'لم يحضر', one: 'status_no_show' },
    ],
  },
  {
    title: 'نتائج مكالمة التذكير والحضور',
    hint: 'ما يختاره الموظف بعد مكالمة التذكير، وحالة الحجز قبل تسجيل الحضور.',
    single: true,
    rows: [
      { label: 'أكّد الحضور', one: 'reminder_confirmed' },
      { label: 'لم يرد', one: 'reminder_no_answer' },
      { label: 'طلب التأجيل', one: 'reminder_rescheduled' },
      { label: 'ألغى', one: 'reminder_cancelled' },
      { label: 'العميل حضر', hint: 'الكلمة المختصرة في جدول الحجوزات', one: 'attended' },
      { label: 'لم يُسجَّل الحضور', one: 'attendance_pending' },
    ],
  },
  {
    title: 'أزرار الموظف',
    hint: 'الأفعال على أزرار التطبيق وصفحة العمل.',
    single: true,
    rows: [
      { label: 'احجز', one: 'act_book' },
      { label: 'تابع', one: 'act_follow' },
      { label: 'اتصل', one: 'act_call' },
      { label: 'واتساب', one: 'act_whatsapp' },
      { label: 'أغلق الليد', one: 'act_close' },
    ],
  },
];

const FEATURE_ROWS: { key: FeatureKey; label: string; hint: (t: Terms) => string }[] = [
  { key: 'plan_followup', label: 'متابعة ما بعد الحجز', hint: (t) => `صفحة "${t.plan}" في القائمة.` },
  { key: 'unit_report', label: 'التقرير المطبوع', hint: (t) => `صفحة "تقرير ${withAl(t.unit)}" في القائمة.` },
  { key: 'unit_portal', label: 'صفحة خاصة لكل جهة', hint: (t) => `رابط ${withAl(t.unit)} يطّلع منه على حجوزاته. (الصفحة قيد الإنشاء)` },
  { key: 'public_form', label: 'نموذج التسجيل العام', hint: () => 'صفحة عامة يسجّل العملاء منها بياناتهم. (الصفحة قيد الإنشاء)' },
  {
    key: 'call_recording',
    label: 'تسجيل المكالمات',
    hint: (t) =>
      `عند التفعيل يبحث التطبيق عن تسجيل كل مكالمة مع ${t.leads} ويرفعه، وإذا لم يجده يصل تنبيه «مكالمة بدون تسجيل». عند الإيقاف تُرسَل نتيجة المكالمة بدون تسجيل، ولا يبحث التطبيق عن التسجيلات، ولا تصل تنبيهات، وتختفي صفحة «تسجيلات المكالمات».`,
  },
];

const MAX_TERM = 40;

/** A new SaaS page (not in the original), built from the dashboard's own tokens and components. */
export function CompanySettingsView({ initial, industries, canWrite }: { initial: CompanyProfileDetails; industries: IndustryTemplate[]; canWrite: boolean }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(() => fromProfile(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast, toasts } = useToasts();

  const template = industries.find((i) => i.key === form.industry) ?? industries[0];
  // What the dashboard will say once saved: the chosen template with the typed words on top.
  const preview = Object.fromEntries(TERM_KEYS.map((k) => [k, form.terms[k].trim() || template.terms[k]])) as Terms;
  const logoOk = !form.logo.trim() || /^https:\/\/\S+$/.test(form.logo.trim());

  const setTerm = (k: TermKey, v: string) => setForm((f) => ({ ...f, terms: { ...f.terms, [k]: v } }));

  /** A new industry brings its own features; the owner's own words stay typed in. */
  function chooseIndustry(key: string) {
    const next = industries.find((i) => i.key === key);
    // «تسجيل المكالمات» is the company's own choice, not part of its field: a new industry leaves it as it is
    setForm((f) => ({ ...f, industry: key, features: next ? { ...next.features, call_recording: f.features.call_recording } : f.features }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || busy) return;
    if (!form.name.trim()) return setError('اسم الشركة مطلوب');
    if (!logoOk) return setError('يجب أن يبدأ رابط الشعار بـ https://');
    const body = buildChanges(saved, form, template);
    if (!Object.keys(body).length) return toast('لا توجد تغييرات للحفظ');
    setBusy(true);
    setError('');
    try {
      const next = await apiRequest<CompanyProfileDetails>('/company-profile', { method: 'PATCH', body });
      setSaved(next);
      setForm(fromProfile(next));
      toast('حُفظت إعدادات الشركة', 'good');
      router.refresh(); // the menu, the name in the sidebar and every page's words follow
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'حدثت مشكلة، حاول مرة أخرى');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <form onSubmit={save} noValidate>
      {!canWrite && <p className="hint">الاشتراك منتهٍ: يمكنك الاطلاع على الإعدادات فقط، ولن تتمكن من تغييرها حتى يتجدد الاشتراك.</p>}
      <fieldset disabled={!canWrite || busy} className="settings-fieldset">
        <section>
          <h3>بيانات الشركة</h3>
          <div className="card settings-card">
            <div className="field">
              <label htmlFor="company-name">اسم الشركة</label>
              <input id="company-name" type="text" maxLength={255} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="company-logo">رابط اللوجو</label>
              <div className="logo-row">
                <input id="company-logo" type="text" inputMode="url" dir="ltr" placeholder="https://…" maxLength={1000} value={form.logo} onChange={(e) => setForm({ ...form, logo: e.target.value })} aria-describedby="company-logo-hint" />
                {form.logo.trim() && logoOk && (
                  // eslint-disable-next-line @next/next/no-img-element -- the company's own logo from any https host
                  <img className="logo-preview" src={form.logo.trim()} alt="معاينة اللوجو" />
                )}
              </div>
              <div className="settings-hint" id="company-logo-hint">
                {logoOk ? 'رابط https لصورة الشعار. يظهر في القائمة بدل العلامة. اتركه فارغًا لإزالته.' : 'يجب أن يبدأ الرابط بـ https://'}
              </div>
            </div>
          </div>
        </section>

        <section>
          <h3>مجال الشركة</h3>
          <div className="card settings-card">
            <div className="field">
              <label htmlFor="company-industry">المجال</label>
              <Select id="company-industry" value={form.industry} onChange={(e) => chooseIndustry(e.target.value)} aria-describedby="company-industry-hint">
                {industries.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </Select>
              <div className="settings-hint" id="company-industry-hint">
                المجال يحدد الكلمات والمميزات الافتراضية. الكلمات التي كتبتها بنفسك تبقى كما هي.
              </div>
            </div>
          </div>
        </section>

        <section>
          <h3>المصطلحات والحالات</h3>
          <p className="hint">اكتب الكلمة التي تستخدمها شركتك، واترك الحقل فارغًا لاستخدام الكلمة الافتراضية. تظهر الكلمات في كل الصفحات والتقارير والتطبيق.</p>
          {TERM_GROUPS.map((group) => (
            <div className="terms-group" key={group.title}>
              <h4>{group.title}</h4>
              <p className="hint">{group.hint}</p>
              <div className="card terms-table">
                <div className="term-row head" aria-hidden="true">
                  <span>المعنى</span>
                  {group.single ? <span className="span-2">الاسم عند شركتك</span> : (<><span>مفرد</span><span>جمع</span></>)}
                </div>
                {group.rows.map((row) => (
                  <div className="term-row" key={row.one}>
                    <div className="what">
                      <strong>{row.label}</strong>
                      {row.hint && <span>{row.hint}</span>}
                    </div>
                    <input type="text" maxLength={MAX_TERM} className={row.many ? undefined : 'span-2'} aria-label={row.many ? `${row.label}: مفرد` : row.label} placeholder={template.terms[row.one]} value={form.terms[row.one]} onChange={(e) => setTerm(row.one, e.target.value)} />
                    {row.many && (
                      <input type="text" maxLength={MAX_TERM} aria-label={`${row.label}: جمع`} placeholder={template.terms[row.many]} value={form.terms[row.many]} onChange={(e) => setTerm(row.many!, e.target.value)} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section>
          <h3>المميزات</h3>
          <div className="card settings-card">
            {FEATURE_ROWS.map((f) => (
              <label className="feature-row" key={f.key}>
                <input type="checkbox" checked={form.features[f.key]} onChange={(e) => setForm({ ...form, features: { ...form.features, [f.key]: e.target.checked } })} />
                <div>
                  <strong>{f.label}</strong>
                  <span>
                    {f.hint(preview)} الافتراضي لمجالك: {template.features[f.key] ? 'فعّالة' : 'مقفولة'}.
                  </span>
                </div>
              </label>
            ))}
          </div>
        </section>
      </fieldset>

      {canWrite && (
        <div className="settings-actions">
          <button type="submit" className="primary" disabled={busy}>
            حفظ التغييرات
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setForm(fromProfile(saved));
              setError('');
            }}
          >
            تراجع
          </button>
        </div>
      )}
      <p className="error" role="alert">
        {error}
      </p>
      {toasts}
    </form>
    <NavIconsSection profile={saved} canWrite={canWrite} />
    </>
  );
}

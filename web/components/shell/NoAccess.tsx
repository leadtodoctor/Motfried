import { ShellFooter } from './ShellFooter';

const COPY: Record<string, { title: string; text: string }> = {
  'no-dashboard': {
    title: 'هذه اللوحة للمديرين',
    text: 'يعمل حسابك من تطبيق الجوال. إذا كنت بحاجة إلى صلاحية على اللوحة فتواصل مع مدير الحسابات.',
  },
  platform: {
    title: 'حساب إدارة المنصة',
    text: 'لوحة الشركة ليست خاصة بحساب إدارة المنصة. ستُضاف صفحات المنصة قريبًا.',
  },
  blocked: {
    title: 'الاشتراك غير فعّال',
    text: 'الوصول لبيانات الشركة متوقف الآن. يستطيع المالك تجديد الاشتراك من صفحة الدفع، وبياناتكم كلها محفوظة.',
  },
  error: {
    title: 'الخادم غير متاح',
    text: 'تعذّر الاتصال بالخادم. انتظر قليلًا ثم حدّث الصفحة.',
  },
};

/** One plain screen in the sign-in card's style, for everyone who cannot use the company dashboard right now. */
export function NoAccess({ kind, name }: { kind: keyof typeof COPY; name?: string }) {
  const c = COPY[kind];
  return (
    <div id="login-view">
      <div className="login-card">
        <h2>{c.title}</h2>
        <p>{name ? `${name} — ${c.text}` : c.text}</p>
        {kind !== 'error' && <div className="foot" style={{ display: 'grid', gap: 6 }}><ShellFooter /></div>}
      </div>
    </div>
  );
}

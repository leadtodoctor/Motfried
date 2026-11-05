import type { ReactNode } from 'react';

/** The split sign-in / sign-up screen of the design: brand story on one side, the form on the other. */
export function AuthShell({ children, headline }: { children: ReactNode; headline?: ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-hero">
        <div className="auth-brand">
          <span className="mark"><span className="material-symbols-outlined">local_hospital</span></span>
          متفرّد
        </div>
        <div>
          <h1>{headline ?? <>كل عميل، <em>وكل متابعة</em>، في مكان واحد.</>}</h1>
          <ul className="auth-points">
            <li><span className="material-symbols-outlined">check_circle</span>متابعة العملاء والحجوزات أول بأول</li>
            <li><span className="material-symbols-outlined">check_circle</span>فريق سيلز بصلاحيات واضحة لكل واحد</li>
            <li><span className="material-symbols-outlined">check_circle</span>بيانات كل شركة معزولة تمامًا عن غيرها</li>
          </ul>
        </div>
        <div className="auth-foot">© متفرّد — منصة إدارة العملاء</div>
      </aside>
      <main className="auth-panel">{children}</main>
    </div>
  );
}

import { ChatPanel } from '../../../../components/chat/ChatPanel';

export const dynamic = 'force-dynamic';

/** الدعم: every company's support conversation with the platform, newest first, answered from here. */
export default function SupportPage() {
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>الدعم</h1>
          <p className="sub">رسايل الـ CRM Admin في كل الشركات. الرد بيوصله على طول في الداشبورد.</p>
        </div>
      </div>
      <ChatPanel layout="page" />
    </div>
  );
}

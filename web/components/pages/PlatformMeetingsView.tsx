'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ApiError, apiRequest } from '../../lib/http';
import { MEETING_STATUS, timeLabel, type MeetingStatus, type PlatformMeeting } from '../../lib/meetings';
import { longDate } from '../ui/DatePicker';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

type Tab = 'open' | MeetingStatus | 'all';
const STATUSES: MeetingStatus[] = ['new', 'confirmed', 'done', 'cancelled'];
const ACTION_LABEL: Record<MeetingStatus, string> = { new: 'بانتظار التأكيد', confirmed: 'أكّد الموعد', done: 'تم الاجتماع', cancelled: 'ألغِ' };

const wa = (phone: string | null) => {
  const d = (phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  return `https://wa.me/${d.startsWith('0') ? `2${d}` : d}`;
};

/**
 * «مواعيد الاشتراك»: the meetings companies booked from their billing page when no plan fit them. The platform admin
 * sees who asked and how to reach them, confirms the time, holds the meeting, and then makes the company its own
 * plan from «الباقات والأسعار».
 */
export function PlatformMeetingsView({ initial }: { initial: PlatformMeeting[] }) {
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<Tab>('open');
  const [busy, setBusy] = useState<number | null>(null);
  const { toast, toasts } = useToasts();
  const { openDialog, dialog } = useDialogs();

  const counts = useMemo(() => {
    const c = { new: 0, confirmed: 0, done: 0, cancelled: 0 } as Record<MeetingStatus, number>;
    for (const i of items) c[i.status]++;
    return c;
  }, [items]);

  const shown = items.filter((i) => (tab === 'all' ? true : tab === 'open' ? i.status === 'new' || i.status === 'confirmed' : i.status === tab));
  const patch = (id: number, p: Partial<PlatformMeeting>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function setStatus(m: PlatformMeeting, status: MeetingStatus) {
    if (m.status === status) return;
    setBusy(m.id);
    try {
      const r = await apiRequest<{ status: MeetingStatus; updated_at: string | null }>(`/platform-admin/meetings/${m.id}`, { method: 'PATCH', body: { status } });
      patch(m.id, { status: r.status, updated_at: r.updated_at });
      toast(`صار «${MEETING_STATUS[status].label}»`, 'good');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر الحفظ، حاول مرة أخرى', 'bad');
    } finally {
      setBusy(null);
    }
  }

  async function editNote(m: PlatformMeeting) {
    await openDialog({
      title: 'ملاحظة للشركة',
      sub: 'تظهر للشركة تحت موعدها في صفحة الاشتراك والدفع، مثلًا رابط الاجتماع أو تغيير في الوقت.',
      confirmLabel: 'احفظ',
      fields: [{ name: 'note', label: 'الملاحظة', type: 'textarea', value: m.admin_note ?? '', maxLength: 1000 }],
      submit: async (v) => {
        const r = await apiRequest<{ admin_note: string | null; updated_at: string | null }>(`/platform-admin/meetings/${m.id}`, { method: 'PATCH', body: { admin_note: v.note } });
        patch(m.id, { admin_note: r.admin_note, updated_at: r.updated_at });
        toast('حُفظت الملاحظة', 'good');
      },
    });
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'open', label: `القادمة (${counts.new + counts.confirmed})` },
    { key: 'done', label: `تمت (${counts.done})` },
    { key: 'cancelled', label: `أُلغيت (${counts.cancelled})` },
    { key: 'all', label: `الكل (${items.length})` },
  ];

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>مواعيد الاشتراك</h1>
          <p className="sub">مواعيد حجزتها الشركات من صفحة الاشتراك والدفع لتتفقوا على باقة خاصة بها. بعد الاجتماع أنشئ لها باقتها من «الباقات والأسعار».</p>
        </div>
        <Link href="/platform/plans" className="btn">الباقات والأسعار</Link>
      </div>

      <div className="complaints-bar">
        <div className="section-tabs" role="tablist" aria-label="حالة الموعد">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <strong>{items.length ? 'لا يوجد شيء هنا' : 'لا توجد مواعيد بعد'}</strong>
          {items.length ? 'اختر تبويبًا آخر لترى غيرها.' : 'تظهر هنا المواعيد فور أن تحجزها شركة من صفحة الاشتراك والدفع.'}
        </div>
      ) : (
        <div className="complaints-list">
          {shown.map((m) => {
            const s = MEETING_STATUS[m.status];
            const contacts = [
              { label: 'رقم التواصل', value: m.contact_phone },
              { label: 'هاتف صاحب الطلب', value: m.user.phone },
              { label: 'واتساب الشركة', value: m.company.whatsapp },
              { label: 'هاتف الشركة', value: m.company.phone },
            ].filter((c, i, all) => c.value && all.findIndex((x) => x.value === c.value) === i);
            return (
              <article key={m.id} className={`card complaint-card meeting-card status-${m.status}`}>
                <header className="complaint-head">
                  <div className="complaint-tags">
                    <span className={`badge tone-${s.tone}`}>{s.label}</span>
                    <span className="chip-mono">#{m.id}</span>
                  </div>
                  <span className="cell-sub">طُلب {new Date(m.created_at).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long' })}</span>
                </header>

                <div className="meeting-when">
                  <span className="material-symbols-outlined" aria-hidden="true">event</span>
                  <strong>{longDate(m.meeting_date)}</strong>
                  <span>الساعة {timeLabel(m.meeting_time)}</span>
                </div>

                <dl className="review-facts">
                  <dt>الشركة</dt>
                  <dd>
                    <Link href={`/platform/companies/${m.company.id}`} className="company-link">{m.company.name}</Link>
                  </dd>
                  <dt>صاحب الطلب</dt>
                  <dd><strong>{m.user.name ?? 'حساب محذوف'}</strong></dd>
                  {m.user.email && (
                    <>
                      <dt>البريد</dt>
                      <dd><bdi dir="ltr">{m.user.email}</bdi></dd>
                    </>
                  )}
                  {contacts.map((c) => (
                    <span key={c.label} style={{ display: 'contents' }}>
                      <dt>{c.label}</dt>
                      <dd>
                        <bdi dir="ltr">{c.value}</bdi>
                        {wa(c.value) && (
                          <>
                            {' · '}
                            <a href={wa(c.value)!} target="_blank" rel="noopener noreferrer">واتساب</a>
                          </>
                        )}
                      </dd>
                    </span>
                  ))}
                </dl>

                {m.note && <p className="complaint-body">{m.note}</p>}

                {m.admin_note && (
                  <div className="complaint-note">
                    <span className="cell-sub">ملاحظتك للشركة</span>
                    <p>{m.admin_note}</p>
                  </div>
                )}

                <footer className="complaint-actions">
                  <div className="complaint-status" role="group" aria-label="غيّر الحالة">
                    {STATUSES.filter((st) => st !== 'new').map((st) => (
                      <button key={st} type="button" className={m.status === st ? 'primary' : ''} disabled={busy === m.id} aria-pressed={m.status === st} onClick={() => setStatus(m, st)}>
                        {ACTION_LABEL[st]}
                      </button>
                    ))}
                  </div>
                  <div className="complaint-more">
                    <button type="button" className="link-btn" onClick={() => editNote(m)}>
                      {m.admin_note ? 'عدّل الملاحظة' : 'أضف ملاحظة'}
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {dialog}
      {toasts}
    </section>
  );
}

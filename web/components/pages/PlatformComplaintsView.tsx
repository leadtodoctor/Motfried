'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, KIND_LABEL, STATUS_META, type Complaint, type ComplaintCounts, type ComplaintKind, type ComplaintStatus } from '../../lib/complaints';
import { ApiError, apiRequest } from '../../lib/http';
import { Select } from '../ui/Select';
import { useDialogs } from '../ui/useDialogs';
import { useToasts } from '../ui/useToasts';

type Tab = ComplaintStatus | 'all';
const STATUSES: ComplaintStatus[] = ['new', 'reviewing', 'done'];

/**
 * «الشكاوى والاقتراحات» from the app, every company's: who sent each one exactly (name, role, phone, email) and from
 * which company, what they wrote and their picture. The platform admin moves each one along (جديدة → قيد المراجعة →
 * تمت) and keeps a note on it, e.g. «أُضيفت كميزة في 1.0.105».
 */
export function PlatformComplaintsView({ initial, initialCounts }: { initial: Complaint[]; initialCounts: ComplaintCounts }) {
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<Tab>(initialCounts.new ? 'new' : 'all');
  const [company, setCompany] = useState('');
  const [kind, setKind] = useState<'' | ComplaintKind>('');
  const [busy, setBusy] = useState<number | null>(null);
  const [zoom, setZoom] = useState<Complaint | null>(null);
  const { toast, toasts } = useToasts();
  const { openDialog, confirmDialog, dialog } = useDialogs();

  useEffect(() => {
    if (!zoom) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setZoom(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [zoom]);

  const counts = useMemo(() => {
    const c = { new: 0, reviewing: 0, done: 0 } as Record<ComplaintStatus, number>;
    for (const i of items) c[i.status]++;
    return c;
  }, [items]);

  const companies = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) m.set(i.company.id, i.company.name);
    return [...m].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [items]);

  const shown = items.filter((i) => (tab === 'all' || i.status === tab) && (!company || i.company.id === company) && (!kind || i.kind === kind));

  const patch = (id: number, p: Partial<Complaint>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function setStatus(c: Complaint, status: ComplaintStatus) {
    if (c.status === status) return;
    setBusy(c.id);
    try {
      const r = await apiRequest<{ status: ComplaintStatus; updated_at: string | null }>(`/platform-admin/complaints/${c.id}`, { method: 'PATCH', body: { status } });
      patch(c.id, { status: r.status, updated_at: r.updated_at });
      toast(`صارت «${STATUS_META[status].label}»`, 'good');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر الحفظ، حاول مرة أخرى', 'bad');
    } finally {
      setBusy(null);
    }
  }

  async function editNote(c: Complaint) {
    await openDialog({
      title: 'ملاحظتك على الشكوى',
      sub: 'للمتابعة الداخلية فقط، مثلًا: «أُضيفت كميزة» أو «تم إصلاحها في نسخة 1.0.105».',
      confirmLabel: 'احفظ',
      fields: [{ name: 'note', label: 'الملاحظة', type: 'textarea', value: c.admin_note ?? '', maxLength: 2000 }],
      submit: async (v) => {
        const r = await apiRequest<{ admin_note: string | null; updated_at: string | null }>(`/platform-admin/complaints/${c.id}`, { method: 'PATCH', body: { admin_note: v.note } });
        patch(c.id, { admin_note: r.admin_note, updated_at: r.updated_at });
        toast('حُفظت الملاحظة', 'good');
      },
    });
  }

  async function remove(c: Complaint) {
    if (!(await confirmDialog('حذف هذه الشكوى؟', { sub: 'تُحذف نهائيًا مع صورتها، ولا يمكن استرجاعها.', confirmLabel: 'احذف' }))) return;
    try {
      await apiRequest(`/platform-admin/complaints/${c.id}`, { method: 'DELETE' });
      setItems((list) => list.filter((i) => i.id !== c.id));
      toast('حُذفت الشكوى', 'good');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر الحذف، حاول مرة أخرى', 'bad');
    }
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'new', label: `جديدة (${counts.new})` },
    { key: 'reviewing', label: `قيد المراجعة (${counts.reviewing})` },
    { key: 'done', label: `تمت (${counts.done})` },
    { key: 'all', label: `الكل (${items.length})` },
  ];

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>الشكاوى والاقتراحات</h1>
          <p className="sub">ما يرسله موظفو الشركات من تطبيق الـ Call Center: المشكلة، ومن أرسلها بالضبط، ومن أي شركة.</p>
        </div>
      </div>

      <div className="complaints-bar">
        <div className="section-tabs" role="tablist" aria-label="حالة الشكوى">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="complaints-filters">
          <Select value={company} onChange={(e) => setCompany(e.target.value)} style={{ minWidth: 200 }}>
            <option value="">كل الشركات</option>
            {companies.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          <Select value={kind} onChange={(e) => setKind(e.target.value as '' | ComplaintKind)} style={{ minWidth: 170 }}>
            <option value="">كل الأنواع</option>
            {(Object.keys(KIND_LABEL) as ComplaintKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <strong>{items.length ? 'لا يوجد شيء هنا' : 'لا توجد شكاوى بعد'}</strong>
          {items.length ? 'غيّر الحالة أو الشركة لترى غيرها.' : 'ستظهر هنا رسائل الموظفين من التطبيق فور إرسالها.'}
        </div>
      ) : (
        <div className="complaints-list">
          {shown.map((c) => {
            const s = STATUS_META[c.status];
            return (
              <article key={c.id} className={`card complaint-card status-${c.status}`}>
                <header className="complaint-head">
                  <div className="complaint-tags">
                    <span className={`badge tone-${s.tone}`}>{s.label}</span>
                    <span className="badge tone-brand">{KIND_LABEL[c.kind] ?? c.kind}</span>
                    <span className="chip-mono">#{c.id}</span>
                  </div>
                  <time className="cell-sub" dateTime={c.created_at}>
                    {formatDateTime(c.created_at)}
                  </time>
                </header>

                <dl className="review-facts">
                  <dt>الشركة</dt>
                  <dd>
                    <Link href={`/platform/companies/${c.company.id}`} className="company-link">
                      {c.company.name}
                    </Link>
                  </dd>
                  <dt>المرسل</dt>
                  <dd>
                    <strong>{c.user.name ?? 'حساب محذوف'}</strong>
                    {c.user.role_name && <span className="cell-sub"> · {c.user.role_name}</span>}
                  </dd>
                  {c.user.phone && (
                    <>
                      <dt>الهاتف</dt>
                      <dd>
                        <bdi dir="ltr">{c.user.phone}</bdi>
                      </dd>
                    </>
                  )}
                  {c.user.email && (
                    <>
                      <dt>البريد</dt>
                      <dd>
                        <bdi dir="ltr">{c.user.email}</bdi>
                      </dd>
                    </>
                  )}
                  {c.app_version && (
                    <>
                      <dt>نسخة التطبيق</dt>
                      <dd>
                        <bdi dir="ltr">{c.app_version}</bdi>
                      </dd>
                    </>
                  )}
                </dl>

                <p className="complaint-body">{c.body}</p>

                {c.image_url && (
                  <button type="button" className="complaint-thumb" onClick={() => setZoom(c)} aria-label="كبّر الصورة">
                    <img src={c.image_url} alt={`صورة الشكوى رقم ${c.id}`} loading="lazy" />
                  </button>
                )}

                {c.admin_note && (
                  <div className="complaint-note">
                    <span className="cell-sub">ملاحظتك</span>
                    <p>{c.admin_note}</p>
                  </div>
                )}

                <footer className="complaint-actions">
                  <div className="complaint-status" role="group" aria-label="غيّر الحالة">
                    {STATUSES.map((st) => (
                      <button key={st} type="button" className={c.status === st ? 'primary' : ''} disabled={busy === c.id} aria-pressed={c.status === st} onClick={() => setStatus(c, st)}>
                        {STATUS_META[st].label}
                      </button>
                    ))}
                  </div>
                  <div className="complaint-more">
                    <button type="button" className="link-btn" onClick={() => editNote(c)}>
                      {c.admin_note ? 'عدّل الملاحظة' : 'أضف ملاحظة'}
                    </button>
                    <button type="button" className="link-btn complaint-delete" onClick={() => remove(c)}>
                      احذف
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {zoom?.image_url && (
        <div className="complaint-zoom" role="dialog" aria-modal="true" aria-label="صورة الشكوى" onClick={() => setZoom(null)}>
          <img src={zoom.image_url} alt={`صورة الشكوى رقم ${zoom.id}`} />
          <a href={zoom.image_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            افتحها في نافذة جديدة
          </a>
        </div>
      )}

      {dialog}
      {toasts}
    </section>
  );
}

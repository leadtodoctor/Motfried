'use client';

import './examinations.css';
import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../lib/complaints';
import { apiRequest } from '../../lib/http';
import { SOURCE_LABEL, statusLabel, type LeadRow } from '../../lib/leads';
import { nextCall, splitStory, storyText, type StoryEvent } from '../../lib/lead-story';
import { useTerms } from '../shell/TermsProvider';
import { CopyPhone } from '../ui/CopyPhone';

/** One examination (a visit marked «تم الكشف»): the service, who examined, the day, the lead and the call-centre rep responsible. */
export interface Examination { id: number; day: string | null; leadId: number; name: string | null; phone: string | null; service: string; doctor: string | null; rep: string | null }

type Details = { lead: LeadRow; events: StoryEvent[] } | { error: string };

/** The mouse rests this long on a row before it opens, so crossing the table opens nothing. */
const REST_MS = 120;

/**
 * «الكشوفات التي تمت»: resting the mouse on a client widens the row downwards, pushing the ones under it, to the client's
 * details; moving away closes it. A tap (or Enter) does the same where there is no mouse.
 */
export function ExaminationsTable({ rows, tintOf, noService }: { rows: Examination[]; tintOf: (service: string) => { bg: string; edge: string }; noService: string }) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  /** Rows opened once keep their content, so closing animates it away and opening again is instant. */
  const [seen, setSeen] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<Record<number, Details>>({});
  const asked = useRef(new Set<number>());

  const load = (leadId: number) => {
    if (asked.current.has(leadId)) return;
    asked.current.add(leadId);
    Promise.all([apiRequest<LeadRow>(`/leads/${leadId}`), apiRequest<StoryEvent[]>(`/leads/${leadId}/activity?full=1`)])
      .then(([lead, events]) => setDetails((d) => ({ ...d, [leadId]: { lead, events } })))
      .catch((e) => {
        asked.current.delete(leadId); // the next visit to the row tries again
        setDetails((d) => ({ ...d, [leadId]: { error: e instanceof Error ? e.message : 'حدث خطأ' } }));
      });
  };
  const open = (id: number | null) => {
    setOpenId(id);
    const row = rows.find((x) => x.id === id);
    if (!row) return;
    setSeen((s) => (s.has(row.id) ? s : new Set(s).add(row.id)));
    load(row.leadId);
  };
  const latest = useRef(open);
  latest.current = open;

  // Rows move under a still mouse while others open and close, and the browser reports that as entering and leaving.
  // Only a mouse that really moved chooses a row, so the table never opens one row after another by itself.
  useEffect(() => {
    let x = -1, y = -1;
    let target: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const aim = (id: number | null) => {
      if (id === target) return;
      target = id;
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(id), REST_MS);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || (e.clientX === x && e.clientY === y)) return;
      x = e.clientX; y = e.clientY;
      const tr = (e.target as Element | null)?.closest?.('tr[data-exam]');
      aim(tr && body.current?.contains(tr) ? Number((tr as HTMLElement).dataset.exam) : null);
    };
    const out = () => aim(null);
    document.addEventListener('pointermove', move);
    document.documentElement.addEventListener('mouseleave', out);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('mouseleave', out);
    };
  }, []);

  const touched = useRef(false);
  const toggle = (id: number) => open(openId === id ? null : id);
  return (
    <div className="table-wrap">
      <table className="report-services exam-table">
        <thead><tr><th>اسم العميل</th><th>الخدمة</th><th>تاريخ الكشف</th><th>موظف الكول سنتر</th></tr></thead>
        <tbody ref={body}>
          {rows.map((x) => {
            const tint = tintOf(x.service);
            const isOpen = openId === x.id;
            const edge = { boxShadow: `inset -3px 0 0 ${tint.edge}` };
            return (
              <Fragment key={x.id}>
                <tr data-exam={x.id} className="exam-row" style={{ background: tint.bg }} tabIndex={0} aria-expanded={isOpen}
                  onPointerDown={(e) => { touched.current = e.pointerType !== 'mouse'; }}
                  onClick={() => { if (touched.current) toggle(x.id); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(x.id); } }}>
                  <td style={edge}><b>{x.name || '—'}</b></td>
                  <td>{x.service === noService ? <span className="hint">بدون خدمة</span> : x.service}</td>
                  <td><span dir="ltr">{x.day || '—'}</span></td>
                  <td>{x.rep || '—'}</td>
                </tr>
                <tr data-exam={x.id} className="exam-more no-print" style={{ background: tint.bg }} aria-hidden={!isOpen}>
                  <td colSpan={4} style={edge}>
                    <Unfold open={isOpen}>{seen.has(x.id) && <ClientDetails exam={x} details={details[x.leadId]} />}</Unfold>
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {rows.length === 0 && <tr><td colSpan={4} className="hint">لا توجد كشوفات في المدة</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** Its content's height when open and none when closed, moving linearly between them, and also when the content grows (loaded). */
function Unfold({ open, children }: { open: boolean; children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div className={`exam-unfold${open ? ' open' : ''}`} style={{ height: open ? height : 0 }}><div ref={inner}>{children}</div></div>;
}

function ClientDetails({ exam, details }: { exam: Examination; details: Details | undefined }) {
  const t = useTerms();
  if (!details) return <p className="hint exam-wait" role="status">جارٍ تحميل التفاصيل…</p>;
  if ('error' in details) return <p className="hint exam-wait" role="alert" style={{ color: 'var(--critical)' }}>{details.error}</p>;
  const { lead, events } = details;
  const { calls, notes, log } = splitStory(events, lead.notes, t);
  const wa = lead.whatsapp_phone && lead.whatsapp_phone !== lead.phone ? lead.whatsapp_phone : null;
  return (
    <div className="exam-details">
      <dl className="exam-facts">
        <div><dt>الهاتف</dt><dd><CopyPhone phone={lead.phone} /></dd></div>
        {wa && <div><dt>واتساب</dt><dd><CopyPhone phone={wa} /></dd></div>}
        {lead.alt_phone && <div><dt>{lead.alt_name || 'رقم آخر'}</dt><dd><CopyPhone phone={lead.alt_phone} /></dd></div>}
        {exam.name && lead.name !== exam.name && <div><dt>اسم التسجيل</dt><dd>{lead.name}</dd></div>}
        <div><dt>الحالة</dt><dd>{statusLabel(lead.status, t)}</dd></div>
        <div><dt>{t.campaign}</dt><dd>{lead.campaign_name}</dd></div>
        <div><dt>المصدر</dt><dd>{SOURCE_LABEL[lead.source ?? 'unknown'] ?? lead.source}</dd></div>
        <div className="exam-open"><Link href={`/leads/${lead.id}`}>فتح الملف</Link></div>
      </dl>
      <div className="exam-parts">
        <section>
          <h4>مكالمات المتابعة ({calls.length})</h4>
          {calls.length === 0 && <p className="hint">لم تُسجَّل مكالمة متابعة بعد</p>}
          <ol>
            {calls.map((e, i) => (
              <li key={i}>
                <b>{storyText(e, t)}</b>
                {e.note && <p>{e.note}</p>}
                <Meta at={e.at} by={e.by} />
                {nextCall(e) && <span className="hint">المكالمة القادمة: {nextCall(e)}</span>}
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h4>الملاحظات ({notes.length})</h4>
          {notes.length === 0 && <p className="hint">لا توجد ملاحظات</p>}
          <ol>{notes.map((n, i) => <li key={i}><p>{n.text}</p><Meta at={n.at} by={n.by} about={n.about} /></li>)}</ol>
        </section>
        <section>
          <h4>السجل ({log.length})</h4>
          <ol>{log.map((e, i) => <li key={i}>{storyText(e, t)}<Meta at={e.at} by={e.by} /></li>)}</ol>
        </section>
      </div>
    </div>
  );
}

function Meta({ at, by, about }: { at: string | null; by?: string | null; about?: string | null }) {
  const text = [about, at ? formatDateTime(at) : null, by].filter(Boolean).join(' · ');
  return text ? <span className="hint">{text}</span> : null;
}

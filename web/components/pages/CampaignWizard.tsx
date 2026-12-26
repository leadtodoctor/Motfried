'use client';

import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  placeholderLabel,
  READY_MESSAGES,
  randomPassword,
  type CampaignDetail,
  type CampaignDoctorLink,
  type CampaignMessageDraft,
  type CampaignSetter,
  type CampaignSheet,
} from '../../lib/campaigns';
import { ApiError, apiRequest, errorMessage } from '../../lib/http';
import { DEFAULT_SYNC, formatDateTime, syncLabel } from '../../lib/sheet-sync';
import { examplesFor, messageBodyHint, messageTitleHint } from '../../lib/examples';
import { withAl, type Terms } from '../../lib/terms';
import { useIndustry } from '../shell/TermsProvider';
import type { Doctor, Service } from '../../lib/types';
import { FileDrop } from '../ui/FileDrop';
import { Select } from '../ui/Select';
import { ColumnMapTable, columnsBody, guessUploadMap, PreviewTiles, type RawSheet, type SheetPreview } from './ColumnMapper';
import { linkPasswordError, nameError, textError, urlError } from '../../lib/validate';
import { SyncInterval } from '../ui/SyncInterval';
import { useToasts } from '../ui/useToasts';
import { guideSignal } from '../../lib/guide-signal';
import { askConfirm } from '../ui/ConfirmHost';

const EASE = [0.23, 1, 0.32, 1] as const;
const OTHER = '__other__';
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');

interface Props {
  terms: Terms;
  doctors: Doctor[];
  services: Service[];
  initial: CampaignDetail | null;
}

/**
 * The campaign wizard: six steps, each saved on "التالي", so a campaign left half-way keeps what was done and can be
 * finished later from the campaigns page. Steps after the first need the campaign to exist, so the first creates it.
 */
export function CampaignWizard({ terms: t, doctors, services: initialServices, initial }: Props) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const { toast, toasts } = useToasts();
  const [campaign, setCampaign] = useState<CampaignDetail | null>(initial);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [services, setServices] = useState(initialServices);

  const STEPS = [
    { key: 'basics', title: `بيانات ${withAl(t.campaign)}`, hint: 'الاسم والخدمة' },
    { key: 'doctors', title: t.units, hint: 'من يستقبل الحجوزات' },
    { key: 'messages', title: 'الرسائل', hint: 'نصوص واتساب الجاهزة' },
    { key: 'setters', title: 'Call Center', hint: 'اختياري' },
    { key: 'leads', title: 'مصدر الليدز', hint: 'الشيت ومدة السحب' },
    { key: 'link', title: 'الروابط', hint: 'التسجيل والنتائج' },
  ];

  const go = (to: number) => {
    setDir(to > step ? 1 : -1);
    setStep(Math.max(0, Math.min(STEPS.length - 1, to)));
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };
  const next = () => go(step + 1);
  const back = () => go(step - 1);
  const saved = (c: CampaignDetail) => setCampaign(c);

  const variants = {
    enter: (d: number) => (reduce ? { opacity: 0 } : { opacity: 0, x: d * -40 }),
    center: { opacity: 1, x: 0 },
    exit: (d: number) => (reduce ? { opacity: 0 } : { opacity: 0, x: d * 40 }),
  };

  return (
    <div className="cw">
      <div className="cw-head">
        <div>
          <Link href="/campaigns" className="cw-back-link">← {t.campaigns}</Link>
          <h2>{initial ? `تعديل ${withAl(t.campaign)}: ${initial.name}` : `إنشاء ${t.campaign} جديدة`}</h2>
        </div>
      </div>

      <Stepper steps={STEPS} current={step} reachable={(i) => i === 0 || !!campaign} onPick={go} />

      <div className="cw-stage">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={STEPS[step].key}
            custom={dir}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.32, ease: EASE }}
            className="cw-panel card"
            data-cw-step={STEPS[step].key}
          >
            {step === 0 && <BasicsStep t={t} campaign={campaign} services={services} onServices={setServices} onSaved={(c) => { saved(c); next(); }} />}
            {step === 1 && campaign && <DoctorsStep t={t} campaign={campaign} doctors={doctors} onSaved={(c) => { saved(c); next(); }} onBack={back} />}
            {step === 2 && campaign && <MessagesStep t={t} campaign={campaign} doctors={doctors} onSaved={(c) => { saved(c); next(); }} onUpdate={saved} onBack={back} />}
            {step === 3 && campaign && <SettersStep t={t} campaign={campaign} onDone={next} onBack={back} />}
            {step === 4 && campaign && <LeadsStep t={t} campaign={campaign} services={services} onDone={next} onBack={back} />}
            {step === 5 && campaign && (
              <LinkStep
                t={t}
                campaign={campaign}
                onSaved={saved}
                onBack={back}
                onFinish={() => {
                  toast(`تم حفظ ${withAl(t.campaign)} «${campaign.name}»`, 'good');
                  guideSignal('campaign-saved');
                  router.push('/campaigns');
                  router.refresh();
                }}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      {toasts}
    </div>
  );
}

// ───────────────────────────── stepper ─────────────────────────────

function Stepper({ steps, current, reachable, onPick }: { steps: { key: string; title: string; hint: string }[]; current: number; reachable: (i: number) => boolean; onPick: (i: number) => void }) {
  const reduce = useReducedMotion();
  return (
    <LayoutGroup>
      <ol className="cw-steps" aria-label="خطوات إنشاء الحملة">
        <div className="cw-steps-track" aria-hidden="true">
          <motion.div className="cw-steps-fill" initial={false} animate={{ scaleX: current / (steps.length - 1) }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 22 }} />
        </div>
        {steps.map((s, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo';
          return (
            <li key={s.key} className={`cw-step ${state}`} aria-current={i === current ? 'step' : undefined}>
              <button type="button" onClick={() => onPick(i)} disabled={!reachable(i) || i === current}>
                <span className="cw-step-dot">
                  {i === current && <motion.span layoutId="cw-step-ring" className="cw-step-ring" transition={{ type: 'spring', stiffness: 380, damping: 30 }} />}
                  <AnimatePresence mode="wait" initial={false}>
                    {state === 'done' ? (
                      <motion.svg key="ok" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }}>
                        <path d="M3.5 8.5l3 3 6-7" />
                      </motion.svg>
                    ) : (
                      <motion.span key="n" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }}>
                        {i + 1}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
                <span className="cw-step-text">
                  <b>{s.title}</b>
                  <small>{s.hint}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </LayoutGroup>
  );
}

// ───────────────────────────── shared bits ─────────────────────────────

function StepHead({ title, lead }: { title: string; lead: ReactNode }) {
  return (
    <div className="cw-step-head">
      <h3>{title}</h3>
      <p>{lead}</p>
    </div>
  );
}

function Footer({ onBack, primary, busy, disabled, extra }: { onBack?: () => void; primary: string; busy?: boolean; disabled?: boolean; extra?: ReactNode }) {
  return (
    <div className="cw-foot">
      {onBack ? (
        <button type="button" className="cw-btn-ghost" onClick={onBack} disabled={busy}>
          السابق
        </button>
      ) : (
        <span />
      )}
      <div className="cw-foot-end">
        {extra}
        <motion.button type="submit" className="primary cw-btn-main" data-guide="cw-next" disabled={busy || disabled} whileTap={{ scale: 0.97 }}>
          {busy ? <span className="cw-spin" aria-hidden="true" /> : null}
          {busy ? 'جارٍ الحفظ…' : primary}
        </motion.button>
      </div>
    </div>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  return (
    <AnimatePresence>
      {text && (
        <motion.p className="cw-error" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
          {text}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

const Reveal = ({ show, children }: { show: boolean; children: ReactNode }) => (
  <AnimatePresence initial={false}>
    {show && (
      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: EASE }} style={{ overflow: 'hidden' }}>
        {children}
      </motion.div>
    )}
  </AnimatePresence>
);

// ───────────────────────────── step 1 ─────────────────────────────

function BasicsStep({ t, campaign, services, onServices, onSaved }: { t: Terms; campaign: CampaignDetail | null; services: Service[]; onServices: (s: Service[]) => void; onSaved: (c: CampaignDetail) => void }) {
  const industry = useIndustry();
  const [name, setName] = useState(campaign?.name ?? '');
  const [serviceId, setServiceId] = useState(campaign?.service ? String(campaign.service.id) : '');
  const [newService, setNewService] = useState('');
  const [workStart, setWorkStart] = useState(campaign?.workStart ?? '');
  const [workEnd, setWorkEnd] = useState(campaign?.workEnd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = services.filter((s) => s.active);
  const other = serviceId === OTHER;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const nameProblem = textError(name, { required: true, label: `اسم ${withAl(t.campaign)}`, min: 2, max: 255 });
    if (nameProblem) return setError(nameProblem);
    if (!serviceId) return setError(`يُرجى اختيار ${withAl(t.service)}، أو إضافة ${t.service} جديدة من «${t.service} أخرى…»`);
    if (other) {
      const svc = nameError(newService, { required: true, label: `اسم ${withAl(t.service)}`, max: 255 });
      if (svc) return setError(svc);
    }
    if (workStart && workEnd && workStart >= workEnd) return setError('وقت نهاية الشغل يجب أن يكون بعد وقت البداية');
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), ...(other ? { newServiceName: newService.trim() } : { serviceId: Number(serviceId) }), workStart: workStart || null, workEnd: workEnd || null };
      const c = campaign
        ? await apiRequest<CampaignDetail>(`/campaigns/${campaign.id}/info`, { method: 'PATCH', body })
        : await apiRequest<CampaignDetail>('/campaigns', { method: 'POST', body });
      if (other) onServices(await apiRequest<Service[]>('/services').catch(() => services));
      onSaved(c);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <StepHead title={`بيانات ${withAl(t.campaign)}`} lead={`اختر اسمًا واضحًا ل${withAl(t.campaign)} و${withAl(t.service)} التي تُعلن عنها.`} />
      <div className="cw-grid-2">
        <div className="field">
          <label htmlFor="cw-name">اسم {withAl(t.campaign)}</label>
          <input id="cw-name" type="text" maxLength={255} value={name} onChange={(e) => setName(e.target.value)} placeholder={`مثال: ${examplesFor(industry).campaignName}`} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="cw-service">{t.service}</label>
          <Select id="cw-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} placeholder={`اختر ${withAl(t.service)}`}>
            <option value="" disabled>اختر {withAl(t.service)}</option>
            {active.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value={OTHER}>{t.service} أخرى…</option>
          </Select>
        </div>
      </div>
      <Reveal show={other}>
        <div className="field cw-new-service">
          <label htmlFor="cw-new-service">اسم {withAl(t.service)} الجديدة</label>
          <input id="cw-new-service" type="text" maxLength={255} value={newService} onChange={(e) => setNewService(e.target.value)} placeholder={`اكتب اسم ${withAl(t.service)}`} />
          <p className="cw-note">ستُضاف إلى قائمة {t.services} في الشركة إن لم تكن موجودة من قبل.</p>
        </div>
      </Reveal>
      <div className="cw-grid-2">
        <div className="field">
          <label htmlFor="cw-work-start">مواعيد الشغل: من <small className="cw-note" style={{ display: 'inline' }}>(اختياري)</small></label>
          <input id="cw-work-start" type="time" dir="ltr" value={workStart} onChange={(e) => setWorkStart(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cw-work-end">مواعيد الشغل: إلى <small className="cw-note" style={{ display: 'inline' }}>(اختياري)</small></label>
          <input id="cw-work-end" type="time" dir="ltr" value={workEnd} onChange={(e) => setWorkEnd(e.target.value)} />
        </div>
      </div>
      <p className="cw-note">اتركها فارغة لتُستخدم مواعيد {withAl(t.unit)} نفسه في حجز التطبيق.</p>
      <ErrorLine text={error} />
      <Footer primary={campaign ? 'حفظ ومتابعة' : `إنشاء ${withAl(t.campaign)} ومتابعة`} busy={busy} />
    </form>
  );
}

// ───────────────────────────── step 2 ─────────────────────────────

function DoctorsStep({ t, campaign, doctors, onSaved, onBack }: { t: Terms; campaign: CampaignDetail; doctors: Doctor[]; onSaved: (c: CampaignDetail) => void; onBack: () => void }) {
  const active = doctors.filter((d) => d.active);
  const [all, setAll] = useState(campaign.allDoctors);
  const [picked, setPicked] = useState<Set<number>>(new Set(campaign.doctorIds));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = q ? active.filter((d) => `${d.name} ${d.city ?? ''}`.includes(q.trim())) : active;

  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!all && !picked.size) return setError(`يُرجى اختيار ${t.unit} واحد على الأقل، أو تفعيل «جميع ${withAl(t.units)}»`);
    setBusy(true);
    setError(null);
    try {
      onSaved(await apiRequest<CampaignDetail>(`/campaigns/${campaign.id}/doctors`, { method: 'PUT', body: { allDoctors: all, doctorIds: all ? [] : [...picked] } }));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <StepHead title={`اختيار ${withAl(t.units)}`} lead={`حدّد من يستقبل ${t.bookings} هذه ${withAl(t.campaign)} من ${withAl(t.units)}. وإذا اخترت أكثر من ${t.unit}، يختار موظف الـ ${t.rep} ${withAl(t.unit)} المناسب عند تسجيل ${withAl(t.booking)} وفق رغبة العميل.`} />
      <label className={`cw-all${all ? ' on' : ''}`}>
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>
          <b>جميع {withAl(t.units)}</b>
          <small>يشمل كل {t.unit} نشط الآن، وكل {t.unit} تضيفه لاحقًا دون الحاجة إلى تعديل {withAl(t.campaign)}.</small>
        </span>
      </label>
      <Reveal show={!all}>
        <div className="cw-doc-tools">
          {active.length > 8 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`ابحث عن ${t.unit}…`} aria-label={`بحث في ${withAl(t.units)}`} />}
          <span className="cw-count">تم اختيار {picked.size} من {active.length}</span>
          <button type="button" className="cw-btn-ghost" onClick={() => setPicked(new Set(active.map((d) => d.id)))}>اختيار الكل</button>
          {picked.size > 0 && <button type="button" className="cw-btn-ghost" onClick={() => setPicked(new Set())}>إلغاء الاختيار</button>}
        </div>
        {active.length === 0 ? (
          <div className="empty"><strong>لا يوجد {t.units} نشطون</strong>أضف {t.unit} من صفحة {withAl(t.units)} أولًا.</div>
        ) : (
          <motion.div className="cw-doc-grid" layout>
            {shown.map((d, i) => {
              const on = picked.has(d.id);
              return (
                <motion.label
                  key={d.id}
                  className={`cw-doc${on ? ' on' : ''}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: Math.min(i, 12) * 0.025, ease: EASE }}
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                >
                  <input type="checkbox" checked={on} onChange={() => toggle(d.id)} />
                  <span>
                    <b>{d.name}</b>
                    {d.city && <small>{d.city}</small>}
                  </span>
                </motion.label>
              );
            })}
          </motion.div>
        )}
      </Reveal>
      <ErrorLine text={error} />
      <Footer onBack={onBack} primary="حفظ ومتابعة" busy={busy} />
    </form>
  );
}

// ───────────────────────────── step 3 ─────────────────────────────

interface Sources { doctors: { id: number; name: string; count: number }[]; campaigns: { id: number; name: string; count: number }[] }

/**
 * The campaign's messages: the general ones (every doctor), and - for a campaign of several doctors - each doctor's own
 * wording when he wants it. A lead booked with a doctor who has his own messages gets those; everyone else the general ones.
 */
function MessagesStep({ t, campaign, doctors, onSaved, onUpdate, onBack }: { t: Terms; campaign: CampaignDetail; doctors: Doctor[]; onSaved: (c: CampaignDetail) => void; onUpdate: (c: CampaignDetail) => void; onBack: () => void }) {
  const own = campaign.allDoctors ? doctors.filter((d) => d.active) : doctors.filter((d) => campaign.doctorIds.includes(Number(d.id)));
  const [scope, setScope] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const perDoctor = (id: number) => campaign.doctorMessages?.find((x) => x.doctorId === id)?.messages ?? [];
  const current = scope == null ? null : own.find((d) => Number(d.id) === scope) ?? null;
  return (
    <>
      {own.length > 1 && (
        <div className="cw-scope" role="tablist" aria-label={`رسائل حسب ${withAl(t.unit)}`}>
          <button type="button" role="tab" aria-selected={scope == null} className={scope == null ? 'on' : ''} onClick={() => { setScope(null); setNote(null); }}>
            الرسائل العامة <small>لكل {t.units}</small>
          </button>
          {own.map((d) => {
            const n = perDoctor(Number(d.id)).length;
            return (
              <button key={d.id} type="button" role="tab" aria-selected={scope === Number(d.id)} className={scope === Number(d.id) ? 'on' : ''} onClick={() => { setScope(Number(d.id)); setNote(null); }}>
                {d.name} <small>{n ? `${n} رسالة خاصة` : 'يستخدم العامة'}</small>
              </button>
            );
          })}
        </div>
      )}
      {note && <p className="cw-saved-note" role="status">{note}</p>}
      <MessagesEditor
        key={scope ?? 'all'}
        t={t}
        campaign={campaign}
        doctorId={scope}
        doctorName={current?.name ?? null}
        initial={scope == null ? campaign.messages : perDoctor(scope)}
        onBack={onBack}
        onSaved={(c, count) => {
          if (scope == null) return onSaved(c);
          onUpdate(c);
          setNote(count ? `حُفظت ${count} رسالة خاصة بـ${current?.name ?? ''}.` : `${current?.name ?? ''} يستخدم الآن الرسائل العامة.`);
          setScope(null);
        }}
      />
    </>
  );
}

function MessagesEditor({ t, campaign, doctorId, doctorName, initial, onSaved, onBack }: {
  t: Terms; campaign: CampaignDetail; doctorId: number | null; doctorName: string | null; initial: CampaignMessageDraft[];
  onSaved: (c: CampaignDetail, count: number) => void; onBack: () => void;
}) {
  const industry = useIndustry();
  // a campaign without general messages starts with the ready ones, to edit or delete before saving
  const startsReady = !initial.length && doctorId == null;
  const [list, setList] = useState<CampaignMessageDraft[]>(initial.length ? initial : startsReady ? READY_MESSAGES.map((m) => ({ ...m })) : []);
  const [sources, setSources] = useState<Sources | null>(null);
  const [source, setSource] = useState('');
  const [copying, setCopying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef<{ index: number; el: HTMLTextAreaElement } | null>(null);
  const keySeq = useRef(0);
  const [keys, setKeys] = useState<number[]>(() => list.map(() => keySeq.current++));

  useEffect(() => {
    apiRequest<Sources>('/campaigns/message-sources').then(setSources).catch(() => setSources({ doctors: [], campaigns: [] }));
  }, []);

  const replace = (msgs: CampaignMessageDraft[]) => {
    setList(msgs);
    setKeys(msgs.map(() => keySeq.current++));
  };

  async function copy() {
    if (!source) return;
    if (list.length && !(await askConfirm('استبدال الرسائل الحالية؟', { sub: 'ستحل الرسائل المنسوخة محل الرسائل الموجودة الآن في هذه الشاشة.', confirmLabel: 'استبدال', danger: false }))) return;
    setCopying(true);
    setError(null);
    try {
      const [kind, id] = source.split(':');
      if (kind === 'r') {
        replace(READY_MESSAGES.map((m) => ({ ...m })));
        return;
      }
      if (kind === 'g') {
        if (!campaign.messages.length) setError('لا توجد رسائل عامة في هذه الحملة بعد');
        else replace(campaign.messages.map((m) => ({ title: m.title, body: m.body })));
        return;
      }
      const r = await apiRequest<{ messages: CampaignMessageDraft[] }>('/campaigns/messages/copy', { method: 'POST', body: kind === 'd' ? { fromDoctorId: Number(id) } : { fromCampaignId: Number(id) } });
      if (!r.messages.length) setError('لا توجد رسائل في المصدر المختار');
      else replace(r.messages);
    } catch (err) {
      setError(errText(err));
    } finally {
      setCopying(false);
    }
  }

  const update = (i: number, patch: Partial<CampaignMessageDraft>) => setList((l) => l.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const remove = (i: number) => {
    setList((l) => l.filter((_, j) => j !== i));
    setKeys((k) => k.filter((_, j) => j !== i));
  };
  const add = () => {
    setList((l) => [...l, { title: '', body: '' }]);
    setKeys((k) => [...k, keySeq.current++]);
  };

  /** Puts {{key}} where the caret is in the last message box used. */
  function insert(key: string) {
    const f = focused.current;
    if (!f || !list[f.index]) return;
    const token = `{{${key}}}`;
    const el = f.el;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const body = el.value.slice(0, start) + token + el.value.slice(end);
    update(f.index, { body });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = list.map((m) => ({ title: m.title.trim(), body: m.body.trim() })).filter((m) => m.title || m.body);
    if (clean.some((m) => !m.title || !m.body)) return setError('كل رسالة تحتاج عنوانًا ونصًا');
    setBusy(true);
    setError(null);
    try {
      const body = doctorId == null ? { messages: clean } : { messages: clean, doctorId };
      onSaved(await apiRequest<CampaignDetail>(`/campaigns/${campaign.id}/messages`, { method: 'PUT', body }), clean.length);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const hasSources = true; // the ready messages are always there to copy

  return (
    <form onSubmit={submit} noValidate>
      {doctorId == null ? (
        <StepHead title={`رسائل ${withAl(t.campaign)}`} lead="الرسائل التي يرسلها الـ Call Center للعميل على واتساب. انسخها من مصدر جاهز ثم عدّلها، أو اكتبها من البداية." />
      ) : (
        <StepHead title={`رسائل ${doctorName ?? ''} في ${withAl(t.campaign)}`} lead={`تظهر للـ Call Center بدل الرسائل العامة مع كل ${t.lead} محجوز عند ${doctorName ?? ''}. اتركها فارغة واحفظ ليستخدم الرسائل العامة.`} />
      )}

      <div className="cw-copy">
        <Select value={source} onChange={(e) => setSource(e.target.value)} placeholder="انسخ الرسائل من…" disabled={!hasSources} aria-label="مصدر الرسائل">
          <option value="" disabled>
            انسخ الرسائل من…
          </option>
          <option value="r:0">الرسائل الجاهزة من متفرّد ({READY_MESSAGES.length})</option>
          {doctorId != null && campaign.messages.length > 0 && <option value="g:0">الرسائل العامة لهذه {withAl(t.campaign)} ({campaign.messages.length})</option>}
          {sources?.doctors.map((d) => (
            <option key={`d${d.id}`} value={`d:${d.id}`}>
              {t.unit}: {d.name} ({d.count})
            </option>
          ))}
          {sources?.campaigns
            .filter((c) => c.id !== campaign.id)
            .map((c) => (
              <option key={`c${c.id}`} value={`c:${c.id}`}>
                {t.campaign}: {c.name} ({c.count})
              </option>
            ))}
        </Select>
        <button type="button" onClick={copy} disabled={!source || copying}>
          {copying ? 'جارٍ النسخ…' : 'نسخ الرسائل'}
        </button>
      </div>

      <div className="cw-chips" aria-label="المتغيرات المتاحة">
        <span className="cw-chips-label">أدرج متغيرًا في الرسالة المحددة:</span>
        {campaign.placeholders.map((k) => (
          <motion.button key={k} type="button" className="cw-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(k)} whileTap={{ scale: 0.93 }} title={`{{${k}}}`}>
            {placeholderLabel(k, t)}
          </motion.button>
        ))}
      </div>

      {startsReady && list.length > 0 && (
        <p className="cw-saved-note" role="note">أضفنا لك رسائل جاهزة لتبدأ بها: عدّلها كما تشاء أو احذف ما لا تحتاج إليه، ثم اضغط «حفظ ومتابعة».</p>
      )}
      <div className="cw-msgs">
        <AnimatePresence initial={false}>
          {list.map((m, i) => (
            <motion.div key={keys[i]} className="cw-msg" layout initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 30, height: 0, marginBottom: 0 }} transition={{ duration: 0.28, ease: EASE }}>
              <div className="cw-msg-top">
                <input value={m.title} maxLength={60} onChange={(e) => update(i, { title: e.target.value })} placeholder={messageTitleHint(t)} aria-label={`عنوان الرسالة ${i + 1}`} />
                <button type="button" className="cw-icon-btn danger" onClick={() => remove(i)} aria-label={`حذف الرسالة ${i + 1}`} title="حذف">
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
                </button>
              </div>
              <textarea
                value={m.body}
                rows={6}
                maxLength={4000}
                onChange={(e) => update(i, { body: e.target.value })}
                onFocus={(e) => (focused.current = { index: i, el: e.currentTarget })}
                placeholder={messageBodyHint(t, industry)}
                aria-label={`نص الرسالة ${i + 1}`}
              />
            </motion.div>
          ))}
        </AnimatePresence>
        {list.length === 0 && (doctorId == null
          ? <div className="empty"><strong>لا توجد رسائل بعد</strong>انسخ الرسائل من مصدر جاهز، أو أضف رسالة جديدة. يمكنك أيضًا المتابعة دون رسائل.</div>
          : <div className="empty"><strong>{doctorName} يستخدم الرسائل العامة</strong>أضف رسالة أو انسخ الرسائل العامة ثم عدّلها لتكون خاصة به.</div>)}
        <button type="button" className="cw-add" onClick={add}>+ إضافة رسالة</button>
      </div>
      <ErrorLine text={error} />
      <Footer onBack={onBack} primary={doctorId == null ? 'حفظ ومتابعة' : `حفظ رسائل ${doctorName ?? ''}`} busy={busy} />
    </form>
  );
}

// ───────────────────────────── step 4 ─────────────────────────────

function SettersStep({ t, campaign, onDone, onBack }: { t: Terms; campaign: CampaignDetail; onDone: () => void; onBack: () => void }) {
  const [setters, setSetters] = useState<CampaignSetter[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ setters: CampaignSetter[] }>(`/campaigns/${campaign.id}/setters`)
      .then((r) => {
        setSetters(r.setters);
        setPicked(new Set(r.setters.filter((s) => s.linked).map((s) => s.id)));
      })
      .catch((e) => {
        setSetters([]);
        setError(errText(e));
      });
  }, [campaign.id]);

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!setters?.length) return onDone();
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/campaigns/${campaign.id}/setters`, { method: 'PUT', body: { userIds: [...picked] } });
      onDone();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <StepHead title="تعيين الـ Call Center" lead={`خطوة اختيارية: موظف الـ Call Center المختار يسحب ليدز ${withAl(t.campaign)} من التطبيق. يمكن تعديل ذلك لاحقًا من صفحة التوزيع.`} />
      {setters === null ? (
        <div className="cw-skeleton" aria-busy="true">
          {[0, 1, 2].map((i) => <span key={i} />)}
        </div>
      ) : setters.length === 0 ? (
        <div className="empty">
          <strong>لا يوجد موظفو Call Center في الشركة بعد</strong>يمكنك تخطي هذه الخطوة، وإضافة الموظفين لاحقًا من صفحة الحسابات.
        </div>
      ) : (
        <div className="cw-doc-grid">
          {setters.map((s, i) => {
            const on = picked.has(s.id);
            return (
              <motion.label
                key={s.id}
                className={`cw-doc${on ? ' on' : ''}${s.full ? ' muted' : ''}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: Math.min(i, 12) * 0.025, ease: EASE }}
                whileHover={s.full ? undefined : { y: -2 }}
              >
                <input type="checkbox" checked={on} disabled={s.full && !on} onChange={() => toggle(s.id)} />
                <span>
                  <b>{s.name}</b>
                  <small>{s.full && !on ? 'لديه ثلاثة مصادر بالفعل' : s.phone ?? ''}</small>
                </span>
              </motion.label>
            );
          })}
        </div>
      )}
      <ErrorLine text={error} />
      <Footer onBack={onBack} primary={setters?.length ? 'حفظ ومتابعة' : 'متابعة'} busy={busy} extra={setters?.length ? <button type="button" className="cw-btn-ghost" onClick={onDone}>تخطي</button> : null} />
    </form>
  );
}

// ───────────────────────────── step 5 ─────────────────────────────

type Mode = 'sheet' | 'file';

function LeadsStep({ t, campaign, services, onDone, onBack }: { t: Terms; campaign: CampaignDetail; services: Service[]; onDone: () => void; onBack: () => void }) {
  const [mode, setMode] = useState<Mode>('sheet');
  const [sheets, setSheets] = useState<CampaignSheet[] | null>(null);
  const reload = () => apiRequest<CampaignSheet[]>(`/campaigns/${campaign.id}/sheets`).then(setSheets).catch(() => setSheets([]));
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onDone();
      }}
      noValidate
    >
      <StepHead title={`مصدر ليدز ${withAl(t.campaign)}`} lead="اربط رابط Google Sheet ليُسحب منه تلقائيًا كل فترة تحددها، أو ارفع ملفًا مرة واحدة." />

      <div className="cw-seg" role="tablist" aria-label="طريقة إضافة الليدز">
        {(
          [
            ['sheet', 'رابط Google Sheet'],
            ['file', 'رفع ملف Excel أو CSV'],
          ] as [Mode, string][]
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>
            {mode === k && <motion.span layoutId="cw-seg-pill" className="cw-seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span>{label}</span>
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={mode} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }}>
          {mode === 'sheet' ? <SheetLink campaign={campaign} onAdded={reload} /> : <FileUpload campaign={campaign} />}
        </motion.div>
      </AnimatePresence>

      {sheets && sheets.length > 0 && (
        <div className="cw-sheets">
          <h4>الشيتات المرتبطة</h4>
          {sheets.map((s) => (
            <SheetRow key={s.id} sheet={s} onChange={reload} campaignId={campaign.id} t={t} campaignService={campaign.service} services={services} />
          ))}
        </div>
      )}

      <Footer onBack={onBack} primary="متابعة" />
    </form>
  );
}

/** Reads a Google Sheet or a file through the upload endpoint, so the step shows the same column table as «رفع الشيتات». */
async function readSource(campaignId: number, source: { file?: File; sheetUrl?: string }): Promise<RawSheet> {
  const fd = new FormData();
  if (source.file) fd.append('file', source.file);
  else fd.append('sheetUrl', source.sheetUrl ?? '');
  const res = await fetch(`/api/campaigns/${campaignId}/upload`, { method: 'POST', body: fd, cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(res.status, body));
  return body as RawSheet;
}

/** The column table and, once checked, the three numbers: shared by the sheet link and the file upload. */
function MapAndPreview({ raw, map, onMap, preview, checking, onCheck }: { raw: RawSheet; map: Record<string, string>; onMap: (m: Record<string, string>) => void; preview: SheetPreview | null; checking: boolean; onCheck: () => void }) {
  return (
    <div className="cw-map">
      <div className="up-head">
        <h4 style={{ margin: 0 }}>اربط الأعمدة</h4>
        <span className="up-chip">{raw.totalRows} صف · {raw.headers.length} عمود</span>
      </div>
      <p className="hint" style={{ margin: 0 }}>اختر لكل حقل العمود المقابل في الشيت. رقم الجوال وحده مطلوب.</p>
      {raw.sheetWarning && <p className="up-msg warn">{raw.sheetWarning}</p>}
      <ColumnMapTable raw={raw} map={map} onChange={onMap} />
      {!preview && (
        <div className="up-actions">
          <button type="button" className="primary" disabled={checking || !map.phone} onClick={onCheck}>{checking ? 'جارٍ المعاينة…' : 'معاينة'}</button>
        </div>
      )}
      <Reveal show={!!preview}>
        {preview && (
          <div className="cw-review">
            <h4 style={{ margin: '4px 0 0' }}>راجع وأكّد</h4>
            <PreviewTiles preview={preview} />
            {preview.warning && <p className="up-msg warn">{preview.warning}</p>}
          </div>
        )}
      </Reveal>
    </div>
  );
}

function usePreview(campaign: CampaignDetail) {
  const [raw, setRaw] = useState<RawSheet | null>(null);
  const [map, setMapState] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const load = (r: RawSheet | null) => {
    setRaw(r);
    setPreview(null);
    setMapState(r ? guessUploadMap(r.headers) : {});
  };
  const setMap = (m: Record<string, string>) => {
    setMapState(m);
    setPreview(null);
  };
  const check = async () => {
    if (!raw) return;
    const body: Record<string, unknown> = { ...columnsBody(map) };
    if (campaign.service) body.serviceId = campaign.service.id;
    setPreview(await apiRequest<SheetPreview>(`/campaigns/${campaign.id}/upload/${raw.rawToken}/columns`, { method: 'POST', body }));
  };
  const discard = () => {
    if (raw) apiRequest(`/campaigns/${campaign.id}/upload/${raw.rawToken}`, { method: 'DELETE' }).catch(() => {});
  };
  return { raw, map, preview, load, setMap, check, discard };
}

function SheetLink({ campaign, onAdded }: { campaign: CampaignDetail; onAdded: () => void }) {
  const [url, setUrl] = useState('');
  const p = usePreview(campaign);
  const [interval, setIntervalMin] = useState(DEFAULT_SYNC);
  const [busy, setBusy] = useState<'read' | 'check' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function read() {
    if (urlError(url, { required: true, label: 'رابط Google Sheet' }) || !/docs\.google\.com\/spreadsheets\//i.test(url)) return setError('يُرجى لصق رابط Google Sheet كاملًا، مثل https://docs.google.com/spreadsheets/d/…');
    setBusy('read');
    setError(null);
    setDone(null);
    try {
      p.discard();
      p.load(await readSource(campaign.id, { sheetUrl: url.trim() }));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    if (!p.map.phone) return setError('يُرجى اختيار عمود الجوال');
    setBusy('check');
    setError(null);
    try {
      await p.check();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!p.map.phone) return setError('يُرجى اختيار عمود الجوال');
    setBusy('save');
    setError(null);
    try {
      const r = await apiRequest<{ firstPoll: { status: string; added: number; message: string | null } }>(`/campaigns/${campaign.id}/sheets`, {
        method: 'POST',
        body: { label: campaign.name.slice(0, 255), sheetUrl: url.trim(), columns: columnsBody(p.map), intervalMinutes: interval, ...(campaign.service ? { serviceId: campaign.service.id } : {}) },
      });
      guideSignal('sheet-linked');
      setDone(r.firstPoll.status === 'ok' ? `تم ربط الشيت وسحب ${r.firstPoll.added} ليد جديد. سيُسحب تلقائيًا ${syncLabel(interval)}.` : `تم ربط الشيت، لكن السحب الأول لم ينجح: ${r.firstPoll.message ?? ''}`);
      p.discard();
      p.load(null);
      setUrl('');
      onAdded();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="cw-box">
      <div className="cw-url">
        <input type="url" dir="ltr" value={url} onChange={(e) => { setUrl(e.target.value); if (p.raw) { p.discard(); p.load(null); } }} placeholder="https://docs.google.com/spreadsheets/d/…" aria-label="رابط Google Sheet" />
        <button type="button" onClick={read} disabled={!url.trim() || busy !== null}>
          {busy === 'read' ? 'جارٍ القراءة…' : 'قراءة الأعمدة'}
        </button>
      </div>
      <p className="cw-note">يجب أن يكون الشيت متاحًا لأي شخص لديه الرابط (عرض فقط)، والصف الأول عناوين الأعمدة.</p>
      <Reveal show={!!p.raw}>
        {p.raw && (
          <>
            <MapAndPreview raw={p.raw} map={p.map} onMap={p.setMap} preview={p.preview} checking={busy === 'check'} onCheck={check} />
            {p.preview && (
              <div className="cw-map">
                <div className="cw-interval">
                  <span>سحب الليدز تلقائيًا</span>
                  <SyncInterval value={interval} onChange={setIntervalMin} label="مدة سحب الليدز" />
                </div>
                <motion.button type="button" className="primary cw-pull" onClick={save} disabled={busy !== null} whileTap={{ scale: 0.97 }}>
                  {busy === 'save' ? <span className="cw-spin" aria-hidden="true" /> : <PullIcon />}
                  {busy === 'save' ? 'جارٍ الربط والسحب…' : 'ربط الشيت وسحب الليدز الآن'}
                </motion.button>
              </div>
            )}
          </>
        )}
      </Reveal>
      <ErrorLine text={error} />
      <AnimatePresence>{done && <motion.p className="cw-ok" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{done}</motion.p>}</AnimatePresence>
    </div>
  );
}

const PullIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </svg>
);

const ExternalIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

function SheetRow({ sheet, onChange, campaignId, t, campaignService, services }: { sheet: CampaignSheet; onChange: () => void; campaignId?: number; t: Terms; campaignService: CampaignDetail['service']; services: Service[] }) {
  const serviceId = sheet.serviceId ?? campaignService?.id;
  const serviceName = serviceId == null ? null : serviceId === campaignService?.id ? campaignService.name : services.find((s) => Number(s.id) === serviceId)?.name ?? '—';
  const otherService = !!campaignService && serviceId !== campaignService.id;
  const [busy, setBusy] = useState(false);
  const [targets, setTargets] = useState<{ id: number; name: string }[] | null>(null);
  const [moveTo, setMoveTo] = useState('');

  async function openMove() {
    if (targets) { setTargets(null); return; }
    try {
      const rows = await apiRequest<{ id: number; name: string }[]>('/campaigns');
      setTargets(rows.filter((c) => c.id !== campaignId));
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    }
  }
  async function move() {
    const to = targets?.find((c) => String(c.id) === moveTo);
    if (!to) return;
    if (!(await askConfirm(`نقل الشيت «${sheet.label}» إلى «${to.name}»؟`, { sub: 'تدخل ليداته الجديدة تلك الحملة من الآن. الليدز التي دخلت منه من قبل تبقى مكانها.', confirmLabel: 'نقل', danger: false }))) return;
    setBusy(true);
    try {
      await apiRequest(`/sheets/${sheet.id}/move`, { method: 'POST', body: { campaignId: to.id } });
      onChange();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    } finally {
      setBusy(false);
    }
  }
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [interval, setIntervalMin] = useState(sheet.intervalMinutes);

  async function pull() {
    setBusy(true);
    setNote(null);
    try {
      const r = await apiRequest<{ status: string; added: number; message: string | null }>(`/sheets/${sheet.id}/poll`, { method: 'POST', body: {} });
      setNote(r.status === 'ok' ? { text: r.message ?? (r.added ? `تم سحب ${r.added} ليد جديد` : 'لا توجد ليدز جديدة في الشيت') } : { text: r.message ?? 'تعذّر السحب', bad: true });
      onChange();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    } finally {
      setBusy(false);
    }
  }
  async function toggle() {
    setBusy(true);
    setNote(null);
    try {
      await apiRequest(`/sheets/${sheet.id}`, { method: 'PATCH', body: { enabled: !sheet.enabled } });
      setNote({ text: sheet.enabled ? 'تم إيقاف السحب التلقائي. «سحب الليدز الآن» يفضل شغال.' : `تم تشغيل السحب التلقائي: يُسحب ${syncLabel(interval)}.` });
      onChange();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    } finally {
      setBusy(false);
    }
  }
  /** Takes the sheet off the campaign for good: no more reads. The leads it brought in stay where they are. */
  async function unlink() {
    if (!(await askConfirm(`فصل الشيت «${sheet.label}» عن الحملة؟`, { sub: 'لن يُقرأ الشيت بعد الآن ولن تدخل منه ليدز. تبقى الليدز التي دخلت منه سابقًا في مكانها كما هي، ويمكنك ربطه مجددًا لاحقًا عند الحاجة.', confirmLabel: 'فصل الشيت' }))) return;
    setBusy(true);
    setNote(null);
    try {
      await apiRequest(`/sheets/${sheet.id}`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
      setBusy(false);
    }
  }
  async function changeInterval(m: number) {
    setIntervalMin(m);
    if (m < 10 || m > 1440) return;
    try {
      await apiRequest(`/sheets/${sheet.id}`, { method: 'PATCH', body: { intervalMinutes: m } });
      setNote({ text: sheet.enabled ? `سيُسحب ${syncLabel(m)}` : 'اتحفظت المدة، لكن السحب التلقائي متوقف: اضغط «تشغيل السحب التلقائي»' });
    } catch (e) {
      setNote({ text: errText(e), bad: true });
    }
  }

  return (
    <motion.div className={`cw-sheet${sheet.enabled ? '' : ' paused'}`} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="cw-sheet-main">
        <span className={`cw-dot ${!sheet.enabled ? 'off' : sheet.lastStatus === 'error' ? 'bad' : 'good'}`} aria-hidden="true" />
        <div>
          {/^https?:\/\//i.test(sheet.sheetUrl ?? '') ? (
            <a className="cw-sheet-link" href={sheet.sheetUrl} target="_blank" rel="noopener noreferrer" title="فتح الشيت في تبويب جديد">
              <b>{sheet.label}</b>
              <ExternalIcon />
            </a>
          ) : (
            <b>{sheet.label}</b>
          )}
          {!sheet.enabled && <small className="cw-sheet-err">السحب التلقائي متوقف: الليدز مش هتتسحب لوحدها لحد ما تشغّله</small>}
          <small className={otherService ? 'cw-sheet-err' : undefined}>
            {serviceName ? `${t.service}: ${serviceName}` : `بدون ${t.service}`}
            {otherService ? ` (تختلف عن ${t.service} ${withAl(t.campaign)}: ${campaignService.name})` : ''}
          </small>
          <small>
            {sheet.enabled ? `يُسحب ${syncLabel(sheet.intervalMinutes)} · ` : ''}إجمالي ما سُحب: {sheet.totalAdded}
            {sheet.lastPolledAt ? ` · آخر سحب: ${formatDateTime(sheet.lastPolledAt)}` : ''}
            {sheet.lastMessage ? ` · ${sheet.lastStatus === 'error' ? 'آخر خطأ' : 'آخر قراءة'}: ${sheet.lastMessage}` : ''}
          </small>
        </div>
      </div>
      <div className="cw-sheet-actions">
        <SyncInterval value={interval} onChange={changeInterval} label="مدة سحب الليدز" />
        <motion.button type="button" className="primary" onClick={pull} disabled={busy} whileTap={{ scale: 0.96 }}>
          {busy ? <span className="cw-spin" aria-hidden="true" /> : <PullIcon />}
          {busy ? 'جارٍ السحب…' : 'سحب الليدز الآن'}
        </motion.button>
        <button type="button" className={sheet.enabled ? 'cw-btn-ghost' : 'primary'} onClick={toggle} disabled={busy}>{sheet.enabled ? 'إيقاف السحب التلقائي' : 'تشغيل السحب التلقائي'}</button>
        <button type="button" onClick={openMove} disabled={busy} aria-expanded={!!targets}>نقل إلى حملة أخرى</button>
        <button type="button" className="cw-btn-ghost" style={{ color: 'var(--critical)' }} onClick={unlink} disabled={busy}>فصل الشيت</button>
      </div>
      {targets && (
        <div className="cw-move-inner">
          <label className="cw-move-to">
            <span>انقل الشيت إلى</span>
            <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">اختر الحملة</option>
              {targets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </label>
          <button type="button" className="primary" disabled={busy || !moveTo} onClick={move}>نقل</button>
        </div>
      )}
      <AnimatePresence>{note && <motion.p className={note.bad ? 'cw-error' : 'cw-ok'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{note.text}</motion.p>}</AnimatePresence>
    </motion.div>
  );
}

function FileUpload({ campaign }: { campaign: CampaignDetail }) {
  const [file, setFile] = useState<File | null>(null);
  const p = usePreview(campaign);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function start(f: File | null) {
    setFile(f);
    p.discard();
    p.load(null);
    setDone(null);
    setError(null);
    if (!f) return;
    setBusy('read');
    try {
      p.load(await readSource(campaign.id, { file: f }));
    } catch (e) {
      setError(errText(e));
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    if (!p.map.phone) return setError('يُرجى اختيار عمود الجوال');
    setBusy('check');
    setError(null);
    try {
      await p.check();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!p.preview) return;
    setBusy('save');
    setError(null);
    try {
      const r = await apiRequest<{ validCount: number }>(`/campaigns/${campaign.id}/upload/${p.preview.batchToken}/confirm`, { method: 'POST', body: { force: true } });
      setDone(`تم حفظ ${r.validCount} ليد في ${campaign.name}`);
      guideSignal('sheet-linked');
      setFile(null);
      p.load(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="cw-box">
      <FileDrop file={file} onFile={start} accept=".xlsx,.xls,.csv" title="اسحب الملف هنا أو اضغط للاختيار" hint="Excel أو CSV، والصف الأول عناوين الأعمدة" disabled={busy !== null} />
      {busy === 'read' && <p className="cw-note">جارٍ قراءة الملف…</p>}
      <Reveal show={!!p.raw}>
        {p.raw && (
          <>
            <MapAndPreview raw={p.raw} map={p.map} onMap={p.setMap} preview={p.preview} checking={busy === 'check'} onCheck={check} />
            {p.preview && (
              <div className="up-actions">
                <motion.button type="button" className="primary" onClick={confirm} disabled={busy !== null || p.preview.validCount === 0} whileTap={{ scale: 0.97 }}>
                  {busy === 'save' ? 'جارٍ الإضافة…' : p.preview.validCount === 0 ? 'لا يوجد عملاء جدد' : `أضف ${p.preview.validCount} عميل`}
                </motion.button>
                <button type="button" onClick={() => start(null)} disabled={busy !== null}>إلغاء</button>
              </div>
            )}
          </>
        )}
      </Reveal>
      <ErrorLine text={error} />
      <AnimatePresence>{done && <motion.p className="cw-ok" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{done}</motion.p>}</AnimatePresence>
    </div>
  );
}

// ───────────────────────────── step 6 ─────────────────────────────

function LinkStep({ t, campaign, onSaved, onBack, onFinish }: { t: Terms; campaign: CampaignDetail; onSaved: (c: CampaignDetail) => void; onBack: () => void; onFinish: () => void }) {
  const portal = campaign.portal;
  const [password, setPassword] = useState(() => (portal ? '' : randomPassword()));
  const [shownPassword, setShownPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const apply = (p: CampaignDetail['portal']) => onSaved({ ...campaign, portal: p });
  const hasPortal = !!portal;
  const [passKnown, setPassKnown] = useState<boolean | null>(null);
  // the password is kept, so it shows (and copies with the link) every time the page opens
  useEffect(() => {
    if (!hasPortal) return;
    apiRequest<{ password: string | null }>(`/campaigns/${campaign.id}/portal/password`).then((r) => { if (r.password) setShownPassword(r.password); setPassKnown(!!r.password); }).catch(() => {});
  }, [campaign.id, hasPortal]);

  async function save(body: { password?: string; enabled?: boolean }, kind: string) {
    if (body.password !== undefined) {
      const problem = linkPasswordError(body.password, { required: true });
      if (problem) return setError(problem);
    }
    setBusy(kind);
    setError(null);
    try {
      const r = await apiRequest<{ portal: CampaignDetail['portal'] }>(`/campaigns/${campaign.id}/portal`, { method: 'PUT', body });
      apply(r.portal);
      if (kind === 'create') guideSignal('portal-created');
      if (body.password) {
        setShownPassword(body.password);
        setPassword('');
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }
  async function rotate() {
    if (!(await askConfirm('إنشاء رابط جديد؟', { sub: 'سيتوقف الرابط الحالي فورًا، ولن يعمل لمن أُرسل إليه.', confirmLabel: 'إنشاء رابط جديد' }))) return;
    setBusy('rotate');
    try {
      apply((await apiRequest<{ portal: CampaignDetail['portal'] }>(`/campaigns/${campaign.id}/portal/rotate`, { method: 'POST', body: {} })).portal);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }
  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setError('تعذّر النسخ، انسخ النص يدويًا');
    }
  }

  const shareText = portal && shownPassword ? `نتائج ${withAl(t.campaign)} «${campaign.name}»\nالرابط: ${portal.url}\nكلمة المرور: ${shownPassword}` : null;

  return (
    <form onSubmit={(e) => { e.preventDefault(); onFinish(); }} noValidate>
      <FormLink t={t} campaign={campaign} onSaved={onSaved} />

      <StepHead title="رابط نتائج الحملة" lead="أي شخص لديه الرابط وكلمة المرور يرى أرقام الحملة من بدايتها: الليدز والتواصل والحجوزات والحضور، دون أسماء العملاء أو أرقامهم." />

      {!portal ? (
        <div className="cw-box" data-guide="portal-box">
          <div className="field">
            <label htmlFor="cw-pass">كلمة مرور الرابط</label>
            <div className="cw-url">
              <input id="cw-pass" type="text" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" maxLength={64} />
              <button type="button" className="cw-btn-ghost" onClick={() => setPassword(randomPassword())}>توليد كلمة مرور</button>
            </div>
          </div>
          <motion.button type="button" className="primary cw-pull" onClick={() => save({ password }, 'create')} disabled={busy !== null} whileTap={{ scale: 0.97 }}>
            {busy === 'create' ? 'جارٍ الإنشاء…' : 'إنشاء رابط النتائج'}
          </motion.button>
        </div>
      ) : (
        <motion.div className="cw-box cw-link-box" data-guide="portal-box" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}>
          <div className="cw-link-row">
            <code dir="ltr">{portal.url}</code>
            <button type="button" onClick={() => copy(portal.url, 'url')}>{copied === 'url' ? 'تم النسخ ✓' : 'نسخ الرابط'}</button>
          </div>
          {shownPassword && (
            <div className="cw-link-row">
              <code dir="ltr">{shownPassword}</code>
              <button type="button" onClick={() => copy(shownPassword, 'pass')}>{copied === 'pass' ? 'تم النسخ ✓' : 'نسخ كلمة المرور'}</button>
            </div>
          )}
          {!shownPassword && passKnown === false && (
            <small className="cw-hint">كلمة مرور هذا الرابط أُنشئت قبل حفظ كلمات المرور، فلا يمكن عرضها. عيّن كلمة مرور جديدة بالأسفل لتظهر هنا دائمًا.</small>
          )}
          {shareText && (
            <button type="button" className="cw-btn-ghost" onClick={() => copy(shareText, 'all')}>{copied === 'all' ? 'تم النسخ ✓' : 'نسخ الرابط وكلمة المرور معًا'}</button>
          )}
          <label className={`cw-all compact${portal.enabled ? ' on' : ''}`}>
            <input type="checkbox" checked={portal.enabled} onChange={(e) => save({ enabled: e.target.checked }, 'toggle')} disabled={busy !== null} />
            <span><b>{portal.enabled ? 'الرابط مفعّل' : 'الرابط متوقف'}</b><small>{portal.lastSeenAt ? `آخر دخول: ${new Date(portal.lastSeenAt).toLocaleString('ar-EG-u-nu-latn')}` : 'لم يُفتح بعد'}</small></span>
          </label>
          <div className="cw-url">
            <input type="text" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="كلمة مرور جديدة" aria-label="كلمة مرور جديدة" autoComplete="off" maxLength={64} />
            <button type="button" onClick={() => save({ password }, 'pass')} disabled={!password || busy !== null}>تغيير كلمة المرور</button>
            <button type="button" className="cw-btn-ghost" onClick={rotate} disabled={busy !== null}>رابط جديد</button>
          </div>
          <a className="cw-open" href={portal.url} target="_blank" rel="noreferrer">فتح صفحة النتائج ↗</a>
        </motion.div>
      )}
      <ErrorLine text={error} />

      <DoctorLinks t={t} campaign={campaign} />

      <Footer onBack={onBack} primary={`إنهاء وحفظ ${withAl(t.campaign)}`} />
    </form>
  );
}

/**
 * The campaign's registration link: sent to a lead (or put in the ad), it asks for name, phone and WhatsApp, and every
 * submission lands in this campaign as a new lead in its pool.
 */
function FormLink({ t, campaign, onSaved }: { t: Terms; campaign: CampaignDetail; onSaved: (c: CampaignDetail) => void }) {
  const form = campaign.form ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // the link's last part being edited (English letters, digits and dashes), null when not editing
  const [editing, setEditing] = useState<string | null>(null);
  async function run(kind: string, path: string, method: 'PUT' | 'POST', body: Record<string, unknown>): Promise<boolean> {
    setBusy(kind);
    setError(null);
    try {
      const r = await apiRequest<{ form: CampaignDetail['form'] }>(`/campaigns/${campaign.id}/${path}`, { method, body });
      onSaved({ ...campaign, form: r.form });
      if (kind === 'create') guideSignal('form-created');
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }
  const prefix = form ? form.url.slice(0, form.url.lastIndexOf('/') + 1) : '';
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('تعذّر النسخ، انسخ الرابط يدويًا');
    }
  }
  return (
    <div className="cw-form-link" data-guide="form-link">
      <StepHead title={`رابط تسجيل ${t.leads}`} lead={`أرسله إلى ${withAl(t.lead)} أو ضعه في الإعلان: يكتب اسمه ورقم هاتفه ورقم الواتساب، وعند الإرسال يُضاف ${t.lead} جديد مربوط بهذه ${withAl(t.campaign)} ويظهر للـ Call Center. الرقم المسجّل من قبل لا يُضاف مرتين.`} />
      {!form ? (
        <div className="cw-box">
          <motion.button type="button" className="primary cw-pull" onClick={() => run('create', 'form', 'PUT', { enabled: true })} disabled={busy !== null} whileTap={{ scale: 0.97 }}>
            {busy === 'create' ? 'جارٍ الإنشاء…' : 'إنشاء رابط التسجيل'}
          </motion.button>
        </div>
      ) : (
        <div className="cw-box cw-link-box">
          <div className="cw-link-row">
            <code dir="ltr">{form.url}</code>
            <button type="button" onClick={() => copy(form.url)} disabled={!form.enabled}>{copied ? 'تم النسخ ✓' : 'نسخ الرابط'}</button>
          </div>
          {editing !== null && (
            <form className="cw-link-row cw-link-edit" onSubmit={async (e) => { e.preventDefault(); if (await run('path', 'form/path', 'PUT', { slug: editing })) setEditing(null); }}>
              <span dir="ltr" className="cw-link-prefix">{prefix}</span>
              <input dir="ltr" value={editing} autoFocus maxLength={60} aria-label="آخر جزء في الرابط"
                onChange={(e) => setEditing(e.target.value.toLowerCase().replace(/[\s_]+/g, '-'))} placeholder="orthodontics-campaign" />
              <button type="submit" disabled={busy !== null || !editing.trim()}>{busy === 'path' ? 'جارٍ الحفظ…' : 'حفظ'}</button>
              <button type="button" className="cw-btn-ghost" onClick={() => { setEditing(null); setError(null); }} disabled={busy !== null}>إلغاء</button>
            </form>
          )}
          {editing !== null && <small className="cw-hint">حروف إنجليزية وأرقام وشرطة (-) فقط. الرابط القديم هيفضل شغال ويحوّل للجديد.</small>}
          <label className={`cw-all compact${form.enabled ? ' on' : ''}`}>
            <input type="checkbox" checked={form.enabled} onChange={(e) => run('toggle', 'form', 'PUT', { enabled: e.target.checked })} disabled={busy !== null} />
            <span><b>{form.enabled ? 'الرابط يستقبل التسجيلات' : 'الرابط متوقف'}</b><small>{form.enabled ? 'أوقفه عند انتهاء الإعلان' : 'من يفتحه يرى «الرابط غير موجود»'}</small></span>
          </label>
          <div className="cw-url">
            <button type="button" className="cw-btn-ghost" disabled={busy !== null}
              onClick={async () => { if (await askConfirm('إنشاء رابط تسجيل جديد؟', { sub: 'سيتوقف الرابط الحالي فورًا، ولن يعمل لمن أُرسل إليه.', confirmLabel: 'إنشاء رابط جديد' })) void run('rotate', 'form/rotate', 'POST', {}); }}>
              رابط جديد
            </button>
            {editing === null && (
              <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => setEditing(form.url.slice(form.url.lastIndexOf('/') + 1))}>
                تعديل الرابط
              </button>
            )}
            {form.enabled && <a className="cw-open" href={form.url} target="_blank" rel="noreferrer">فتح صفحة التسجيل ↗</a>}
          </div>
        </div>
      )}
      <ErrorLine text={error} />
    </div>
  );
}

/** A personal results link for each doctor of the campaign: each sees only the leads booked with him. */
function DoctorLinks({ t, campaign }: { t: Terms; campaign: CampaignDetail }) {
  const [rows, setRows] = useState<CampaignDoctorLink[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  // the row whose password is being typed: a new link, or a change of the password
  const [editing, setEditing] = useState<{ doctorId: number; value: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ doctors: CampaignDoctorLink[] }>(`/campaigns/${campaign.id}/doctor-links`).then((r) => setRows(r.doctors)).catch((e) => { setRows([]); setError(errText(e)); });
  }, [campaign.id]);

  async function run(doctorId: number, body: { password?: string; enabled?: boolean }): Promise<boolean> {
    setBusy(doctorId);
    setError(null);
    try {
      setRows((await apiRequest<{ doctors: CampaignDoctorLink[] }>(`/campaigns/${campaign.id}/doctor-links/${doctorId}`, { method: 'PUT', body })).doctors);
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function savePassword() {
    if (!editing) return;
    const problem = linkPasswordError(editing.value, { required: true });
    if (problem) return setError(problem);
    if (await run(editing.doctorId, { password: editing.value })) setEditing(null);
  }
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1600); } catch { setError('تعذّر النسخ، انسخ النص يدويًا'); }
  }
  const allMissing = rows?.filter((r) => !r.link) ?? [];

  return (
    <div className="cw-box" style={{ marginTop: 18 }}>
      <div className="cw-step-head" style={{ marginBottom: 4 }}>
        <h3 style={{ fontSize: 16 }}>روابط {withAl(t.units)}</h3>
        <p>لكل {t.unit} رابط شخصي وكلمة مرور خاصة به، يرى منه نتائجه هو في {withAl(t.campaign)} فقط.</p>
      </div>
      {rows === null ? (
        <div className="cw-skeleton"><span /><span /></div>
      ) : rows.length === 0 ? (
        <p className="cw-note">اختر {withAl(t.units)} في الخطوة الثانية أولًا.</p>
      ) : (
        <div className="cw-docs">
          {allMissing.length > 1 && (
            <button type="button" className="cw-btn-ghost" style={{ justifySelf: 'start' }} disabled={busy !== null} onClick={async () => { for (const r of allMissing) await run(r.doctorId, { password: randomPassword() }); }}>
              إنشاء روابط لكل {withAl(t.units)} ({allMissing.length}) بكلمات مرور تلقائية
            </button>
          )}
          {rows.map((r, i) => {
            const pass = r.link?.password ?? null;
            const share = r.link && pass ? `نتائج ${withAl(t.campaign)} «${campaign.name}»\nالرابط: ${r.link.url}\nكلمة المرور: ${pass}` : null;
            const edit = editing?.doctorId === r.doctorId ? editing : null;
            return (
              <motion.div key={r.doctorId} className="cw-doclink" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 10) * 0.04 }}>
                <div>
                  <b>{r.name}</b>
                  <small>{!r.link ? 'لا يوجد رابط بعد' : !r.link.enabled ? 'الرابط متوقف' : r.link.lastSeenAt ? `آخر دخول: ${new Date(r.link.lastSeenAt).toLocaleString('ar-EG-u-nu-latn')}` : 'لم يُفتح بعد'}</small>
                </div>
                <div className="cw-doclink-actions">
                  {!r.link ? (
                    !edit && <button type="button" className="primary" disabled={busy !== null} onClick={() => { setError(null); setEditing({ doctorId: r.doctorId, value: randomPassword() }); }}>إنشاء رابط</button>
                  ) : (
                    <>
                      {share ? (
                        <button type="button" className="primary" onClick={() => copy(share, `s${r.doctorId}`)}>{copied === `s${r.doctorId}` ? 'تم النسخ ✓' : 'نسخ الرابط وكلمة المرور'}</button>
                      ) : (
                        <button type="button" onClick={() => copy(r.link!.url, `u${r.doctorId}`)}>{copied === `u${r.doctorId}` ? 'تم النسخ ✓' : 'نسخ الرابط'}</button>
                      )}
                      {!edit && <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => { setError(null); setEditing({ doctorId: r.doctorId, value: pass ?? '' }); }}>تغيير كلمة المرور</button>}
                      <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => run(r.doctorId, { enabled: !r.link!.enabled })}>{r.link.enabled ? 'إيقاف' : 'تفعيل'}</button>
                    </>
                  )}
                </div>
                {edit ? (
                  <div className="cw-reveal cw-url cw-doclink-pass">
                    <input type="text" dir="ltr" value={edit.value} autoFocus autoComplete="off" maxLength={64} aria-label={`كلمة مرور رابط ${r.name}`} placeholder="اكتب كلمة المرور"
                      onChange={(e) => setEditing({ doctorId: r.doctorId, value: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void savePassword(); } if (e.key === 'Escape') setEditing(null); }} />
                    <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => setEditing({ doctorId: r.doctorId, value: randomPassword() })}>توليد</button>
                    <button type="button" className="primary" disabled={busy !== null || !edit.value} onClick={() => void savePassword()}>
                      {busy === r.doctorId ? 'جارٍ الحفظ…' : r.link ? 'حفظ كلمة المرور' : 'إنشاء الرابط'}
                    </button>
                    <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => { setEditing(null); setError(null); }}>إلغاء</button>
                  </div>
                ) : r.link && (pass ? (
                  <p className="cw-note cw-reveal">
                    كلمة المرور: <code dir="ltr">{pass}</code>{' '}
                    <button type="button" className="cw-btn-link" onClick={() => copy(pass, `p${r.doctorId}`)}>{copied === `p${r.doctorId}` ? 'تم النسخ ✓' : 'نسخ كلمة المرور'}</button>
                  </p>
                ) : (
                  <p className="cw-note cw-reveal">كلمة مرور هذا الرابط أُنشئت قبل حفظ كلمات المرور، فلا يمكن عرضها. اضغط «تغيير كلمة المرور» لتعيين كلمة جديدة تظهر هنا دائمًا.</p>
                ))}
              </motion.div>
            );
          })}
        </div>
      )}
      <ErrorLine text={error} />
    </div>
  );
}

'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PLACEHOLDER_LABELS, randomPassword } from '../../lib/campaigns';
import { clinicLink } from '../../lib/clinic-link';
import { ApiError, apiRequest } from '../../lib/http';
import { withAl } from '../../lib/terms';
import { useTerms } from '../shell/TermsProvider';
import { SheetCard, SheetLinkForm, type LinkedSheet } from './SheetLinker';

const EASE = [0.23, 1, 0.32, 1] as const;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ، يُرجى المحاولة مرة أخرى');

interface Message { id: number; title: string; body: string }
interface Portal { slug: string; url: string; enabled: boolean; lastSeenAt: string | null }
interface Step { key: string; label: string; required: boolean; done: boolean; detail: string; warn?: string | null }

/** Where each setup step is done on this page (the Setter link is on the distribution page). */
const STEP_TARGET: Record<string, string> = { basics: 'dd-profile', sheet: 'dd-sheets', messages: 'dd-messages', portal: 'dd-portal' };

function Section({ id, title, lead, count, children, i }: { id: string; title: string; lead?: ReactNode; count?: number; children: ReactNode; i: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.section
      id={id}
      className="card dd-section"
      initial={reduce ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.05 + i * 0.06, ease: EASE }}
    >
      <div className="dd-section-head">
        <h3>
          {title}
          {count !== undefined && <span className="dd-count">{count}</span>}
        </h3>
        {lead && <p>{lead}</p>}
      </div>
      {children}
    </motion.section>
  );
}

/** Everything about one doctor in one place: setup progress, ready messages, linked Google Sheets and the clinic's own page. */
export function DoctorDetailView({ id, features, profile }: { id: number; features: { unit_portal: boolean }; profile?: ReactNode }) {
  const t = useTerms();
  const reduce = useReducedMotion();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [placeholders, setPlaceholders] = useState<string[]>([]);
  const [sheets, setSheets] = useState<LinkedSheet[]>([]);
  const [campaigns, setCampaigns] = useState<{ id: number; name: string }[]>([]);
  const [portal, setPortal] = useState<Portal | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, m, s, d] = await Promise.all([
        apiRequest<{ steps: Step[] }>(`/doctors/${id}/onboarding`),
        apiRequest<{ messages: Message[]; placeholders?: string[] }>(`/doctors/${id}/messages`),
        apiRequest<LinkedSheet[]>(`/doctors/${id}/sheets`),
        apiRequest<{ campaigns?: { id: number; name: string }[] }>(`/doctors/${id}`),
      ]);
      setSteps(o.steps);
      setMessages(m.messages);
      setPlaceholders(m.placeholders ?? Object.keys(PLACEHOLDER_LABELS));
      setSheets(s);
      setCampaigns((d.campaigns ?? []).filter((c) => !/\(تلقائي\)$/.test(c.name)));
      if (features.unit_portal) setPortal((await apiRequest<{ portal: Portal | null }>(`/doctors/${id}/portal`)).portal);
      else setPortal(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [id, features.unit_portal]);
  useEffect(() => { void load(); }, [load]);

  const done = steps?.filter((s) => s.done).length ?? 0;
  const total = steps?.length ?? 0;
  const jump = (key: string) => {
    const target = STEP_TARGET[key];
    if (target) document.getElementById(target)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    else if (key === 'reps') window.location.href = '/distribution';
  };

  return (
    <div className="dd">
      {error && <p className="cw-error" role="alert">{error}</p>}

      {/* setup progress */}
      <motion.section className="card dd-progress" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
        <div className="dd-progress-head">
          <div>
            <h3>تجهيز {withAl(t.unit)}</h3>
            <p>{steps === null ? 'جارٍ التحميل…' : done === total ? `${withAl(t.unit)} جاهز لاستقبال الليدز` : `أكملت ${done} من ${total} خطوات`}</p>
          </div>
          <Ring value={total ? done / total : 0} label={`${done}/${total}`} />
        </div>
        <div className="dd-steps">
          {(steps ?? []).map((s, i) => (
            <motion.button
              key={s.key}
              type="button"
              className={`dd-step${s.done ? ' done' : s.required ? ' need' : ''}`}
              onClick={() => jump(s.key)}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.1 + i * 0.05, ease: EASE }}
              whileHover={{ y: -2 }}
            >
              <span className="dd-step-icon" aria-hidden="true">
                {s.done ? (
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className="dd-step-text">
                <b>{s.label}{!s.required && !s.done ? ' (اختياري)' : ''}</b>
                <small>{s.warn ?? s.detail}</small>
              </span>
            </motion.button>
          ))}
        </div>
      </motion.section>

      {profile && <div id="dd-profile">{profile}</div>}

      <Section id="dd-sheets" i={1} title="شيتات Google" count={sheets.length} lead={`الليدز تُسحب من الشيت تلقائيًا كل فترة تحددها، وتدخل ل${withAl(t.unit)} مباشرة.`}>
        <div className="dd-sheets">
          <AnimatePresence initial={false}>
            {sheets.map((s) => <SheetCard key={s.id} sheet={s} onChange={load} />)}
          </AnimatePresence>
        </div>
        <SheetLinkForm endpoint={`/doctors/${id}/sheets`} defaultLabel={`شيت ${withAl(t.unit)}`} campaigns={campaigns} onAdded={load} />
      </Section>

      <Section id="dd-messages" i={2} title="الرسائل الجاهزة" count={messages.length} lead="رسائل واتساب التي يرسلها الـ Setter للعميل، بالمتغيرات التي تُملأ تلقائيًا.">
        <Messages doctorId={id} messages={messages} placeholders={placeholders} onChange={load} />
      </Section>

      {features.unit_portal && portal !== undefined && (
        <Section id="dd-portal" i={3} title={`صفحة ${withAl(t.place)}`} lead={`صفحة خاصة ب${withAl(t.unit)} بكلمة مرور: يرى منها حجوزاته ونتائج كل حملة.`}>
          <PortalBox doctorId={id} portal={portal} place={t.place} onChange={load} />
        </Section>
      )}
    </div>
  );
}

function Ring({ value, label }: { value: number; label: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="dd-ring" aria-label={`نسبة التجهيز ${Math.round(value * 100)}%`}>
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="7" />
        <motion.circle
          cx="32" cy="32" r={r} fill="none" stroke="url(#dd-ring-g)" strokeWidth="7" strokeLinecap="round" transform="rotate(-90 32 32)"
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - value) }} transition={{ duration: 0.9, ease: EASE }}
        />
        <defs>
          <linearGradient id="dd-ring-g" x1="0" x2="1"><stop offset="0" stopColor="#7c3aed" /><stop offset="1" stopColor="#2d1b69" /></linearGradient>
        </defs>
      </svg>
      <b>{label}</b>
    </div>
  );
}

// ───────────────────────────── messages ─────────────────────────────

function Messages({ doctorId, messages, placeholders, onChange }: { doctorId: number; messages: Message[]; placeholders: string[]; onChange: () => void }) {
  const [editing, setEditing] = useState<number | 'new' | null>(messages.length ? null : 'new');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  const open = (m: Message | null) => {
    setEditing(m ? m.id : 'new');
    setTitle(m?.title ?? '');
    setBody(m?.body ?? '');
    setError(null);
    requestAnimationFrame(() => area.current?.focus());
  };
  const insert = (key: string) => {
    const el = area.current;
    const token = `{{${key}}}`;
    if (!el) return setBody((b) => b + token);
    const s = el.selectionStart ?? body.length;
    const e = el.selectionEnd ?? s;
    setBody(body.slice(0, s) + token + body.slice(e));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + token.length, s + token.length); });
  };

  async function save() {
    if (!title.trim() || !body.trim()) return setError('الرسالة تحتاج عنوانًا ونصًا');
    setBusy(true);
    setError(null);
    try {
      if (editing === 'new') await apiRequest(`/doctors/${doctorId}/messages`, { method: 'POST', body: { title: title.trim(), body } });
      else await apiRequest(`/doctor-messages/${editing}`, { method: 'PATCH', body: { title: title.trim(), body } });
      setEditing(null);
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(m: Message) {
    if (!window.confirm(`حذف رسالة «${m.title}»؟`)) return;
    try { await apiRequest(`/doctor-messages/${m.id}`, { method: 'DELETE' }); onChange(); } catch (e) { setError(errText(e)); }
  }

  return (
    <div className="dd-msgs">
      <AnimatePresence initial={false}>
        {messages.map((m) =>
          editing === m.id ? null : (
            <motion.div key={m.id} className="dd-msg" layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
              <div className="dd-msg-head">
                <b>{m.title}</b>
                <span>
                  <button type="button" className="cw-btn-ghost" onClick={() => open(m)}>تعديل</button>
                  <button type="button" className="cw-btn-ghost danger" onClick={() => remove(m)}>حذف</button>
                </span>
              </div>
              <p>{m.body}</p>
            </motion.div>
          ),
        )}
      </AnimatePresence>

      <AnimatePresence initial={false} mode="wait">
        {editing !== null ? (
          <motion.div key="editor" className="cw-msg" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25, ease: EASE }}>
            <div className="cw-msg-top">
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="عنوان الرسالة (مثال: تأكيد الحجز)" aria-label="عنوان الرسالة" />
            </div>
            <div className="cw-chips">
              <span className="cw-chips-label">أدرج متغيرًا:</span>
              {placeholders.map((k) => (
                <motion.button key={k} type="button" className="cw-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(k)} whileTap={{ scale: 0.93 }} title={`{{${k}}}`}>
                  {PLACEHOLDER_LABELS[k] ?? k}
                </motion.button>
              ))}
            </div>
            <textarea ref={area} rows={6} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder={'السلام عليكم يا {{case_name}}\nتم تأكيد حجز حضرتك…'} aria-label="نص الرسالة" />
            {error && <p className="cw-error" role="alert">{error}</p>}
            <div className="dd-msg-actions">
              {messages.length > 0 && <button type="button" className="cw-btn-ghost" onClick={() => setEditing(null)} disabled={busy}>إلغاء</button>}
              <motion.button type="button" className="primary" onClick={save} disabled={busy} whileTap={{ scale: 0.97 }}>
                {busy ? 'جارٍ الحفظ…' : editing === 'new' ? 'إضافة الرسالة' : 'حفظ التعديل'}
              </motion.button>
            </div>
          </motion.div>
        ) : (
          <motion.button key="add" type="button" className="cw-add" onClick={() => open(null)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            + إضافة رسالة
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

// ───────────────────────────── the clinic's own page ─────────────────────────────

function PortalBox({ doctorId, portal, place, onChange }: { doctorId: number; portal: Portal | null; place: string; onChange: () => void }) {
  const [password, setPassword] = useState(() => (portal ? '' : randomPassword()));
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const url = portal ? clinicLink(portal.slug) : null;

  async function run(kind: string, fn: () => Promise<unknown>, pass?: string) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      if (pass) { setShown(pass); setPassword(''); }
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1600); } catch { setError('تعذّر النسخ، انسخ النص يدويًا'); }
  }
  const save = () => {
    if (!portal && password.length < 4) return setError('كلمة المرور يجب ألا تقل عن 4 أحرف');
    void run('save', () => apiRequest(`/doctors/${doctorId}/portal`, { method: 'PUT', body: password ? { password } : {} }), password || undefined);
  };

  return (
    <div className="cw-box cw-link-box">
      {portal && url && (
        <>
          <div className="cw-link-row">
            <code dir="ltr">{url}</code>
            <a className="btn primary" href={url} target="_blank" rel="noreferrer">فتح صفحة {withAl(place)} ↗</a>
            <button type="button" onClick={() => copy(url, 'url')}>{copied === 'url' ? 'تم النسخ ✓' : 'نسخ الرابط'}</button>
          </div>
          {shown && (
            <div className="cw-link-row">
              <code dir="ltr">{shown}</code>
              <button type="button" onClick={() => copy(`صفحة ${withAl(place)}\nالرابط: ${url}\nكلمة المرور: ${shown}`, 'all')}>{copied === 'all' ? 'تم النسخ ✓' : 'نسخ الرابط وكلمة المرور'}</button>
            </div>
          )}
          <label className={`cw-all compact${portal.enabled ? ' on' : ''}`}>
            <input type="checkbox" checked={portal.enabled} disabled={busy !== null} onChange={(e) => run('toggle', () => apiRequest(`/doctors/${doctorId}/portal`, { method: 'PUT', body: { enabled: e.target.checked } }))} />
            <span>
              <b>{portal.enabled ? 'الصفحة مفعّلة' : 'الصفحة متوقفة'}</b>
              <small>{portal.lastSeenAt ? `آخر دخول: ${new Date(portal.lastSeenAt).toLocaleString('ar-EG')}` : 'لم تُفتح بعد'}</small>
            </span>
          </label>
        </>
      )}
      <div className="field" style={{ margin: 0 }}>
        <label>{portal ? 'تغيير كلمة المرور' : 'كلمة مرور الصفحة'}</label>
        <div className="cw-url">
          <input type="text" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={portal ? 'كلمة مرور جديدة' : ''} autoComplete="off" />
          <button type="button" className="cw-btn-ghost" onClick={() => setPassword(randomPassword())}>توليد</button>
          <motion.button type="button" className="primary" onClick={save} disabled={busy !== null || (!!portal && !password)} whileTap={{ scale: 0.97 }}>
            {busy === 'save' ? 'جارٍ الحفظ…' : portal ? 'حفظ كلمة المرور' : 'إنشاء الصفحة'}
          </motion.button>
          {portal && (
            <button type="button" className="cw-btn-ghost" disabled={busy !== null} onClick={() => window.confirm('سيتوقف الرابط الحالي فورًا ويُنشأ رابط جديد. هل تريد المتابعة؟') && run('rotate', () => apiRequest(`/doctors/${doctorId}/portal/rotate`, { method: 'POST', body: {} }))}>
              رابط جديد
            </button>
          )}
        </div>
      </div>
      <AnimatePresence>{error && <motion.p className="cw-error" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{error}</motion.p>}</AnimatePresence>
    </div>
  );
}

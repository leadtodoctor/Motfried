'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { STATUS_COLOR, statusLabel } from '../../lib/leads';
import { withAl, type Terms } from '../../lib/terms';
import { useTerms } from '../shell/TermsProvider';

/** One row of /overview/day's detail: a count for one rep and one unit (and a kind, status or outcome). */
export interface DetailRow {
  repId?: string | null; repName?: string | null; doctorId?: number | null; doctorName?: string | null; n: number;
  kind?: string; status?: string; outcome?: string; cancelled?: number; called?: number;
}
export interface DaySets {
  leadsToday: {
    total: number; bySource: Record<string, number>;
    /** People who registered again with a number already in the system (no new lead): counted beside the new ones. */
    returned?: number;
    byDoctor: { doctorId: number; doctorName: string; n: number; returned?: number }[];
    byCampaign?: { campaignId: number; campaignName: string; doctorId: number | null; doctorName: string | null; n: number; returned?: number }[];
    period?: { from: string | null; to: string | null; isRange: boolean };
    detail?: DetailRow[];
  };
  activity: {
    bookingsMade: number; bookingsMadeCancelled: number; planStarted: number; outcomesLeads: number;
    visits: { total: number; examined: number; noShow: number; cancelled: number; unrecorded: number };
    outcomes: Record<string, number>;
    detail?: { made: DetailRow[]; visits: DetailRow[]; started: DetailRow[]; outcomes: DetailRow[] };
  };
}

interface Group { name: string; n: number; under: Map<string, number>; cancelled: number; called: number; unownedN: number; unowned: boolean }
interface Def {
  key: string; value: number; label: string; pct: number | null; color: string; rows: DetailRow[] | null; help: string;
  unowned: string; describe: (side: 'rep' | 'unit', g: Group) => string;
}

const SOURCE_LABEL: Record<string, string> = { link: 'من نموذج الجهة', sheet: 'من الشيتات', rep: 'أضافها الموظف', upload: 'من الرفع', import: 'استيراد', manual: 'أضافتها الإدارة' };
const SOURCE_COLOR: Record<string, string> = { link: 'var(--accent)', sheet: 'var(--good)', rep: 'var(--warning)', upload: 'var(--violet)', import: 'var(--text-muted)', manual: 'var(--text-muted)' };
const SOURCE_ALWAYS = ['link', 'sheet', 'rep'];
const SOURCE_MORE = ['upload', 'import', 'manual'];
const OUTCOME_ORDER = ['very_interested', 'interested', 'follow_up', 'booked', 'not_interested', 'no_answer', 'unreachable'];
const QUIET = 'var(--gridline)';

const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null);

function group(rows: DetailRow[], side: 'rep' | 'unit', unowned: string, noUnit: string): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    const name = side === 'rep' ? r.repName || unowned : r.doctorName || noUnit;
    const other = side === 'rep' ? r.doctorName || noUnit : r.repName || unowned;
    const g = map.get(name) ?? { name, n: 0, under: new Map(), cancelled: 0, called: 0, unownedN: 0, unowned: side === 'rep' && !r.repName };
    const k = Number(r.n) || 0;
    g.n += k;
    g.cancelled += Number(r.cancelled) || 0;
    g.called += Number(r.called) || 0;
    if (!r.repName) g.unownedN += k;
    g.under.set(other, (g.under.get(other) || 0) + k);
    map.set(name, g);
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
}

/** The rows behind one tile, by rep (with the units under each) and by unit (with the reps). */
function Breakdown({ def, when, t, onClose }: { def: Def; when: string; t: Terms; onClose: () => void }) {
  const rows = def.rows ?? [];
  const total = rows.reduce((s, r) => s + (Number(r.n) || 0), 0);
  const noUnit = `دون ${t.unit}`;
  const column = (side: 'rep' | 'unit') => {
    const groups = group(rows, side, def.unowned, noUnit);
    return (
      <div className="ov-bd-col">
        <h5>{side === 'rep' ? `حسب ${t.rep}` : `حسب ${t.unit}`}</h5>
        <ul className="ov-bd-list">
          {groups.map((g) => (
            <li key={g.name}>
              <div className="ov-bd-row"><span>{g.name}</span><b>{g.n}<small> ({pctOf(g.n, total)}%)</small></b></div>
              <p className="ov-bd-meaning">{def.describe(side, g)}</p>
              <p className="ov-bd-sub">
                {side === 'rep' ? `حسب ${t.unit}: ` : `حسب ${t.rep}: `}
                {[...g.under.entries()].sort((a, b) => b[1] - a[1]).map(([o, k]) => `${o} ${k}`).join(' · ')}
              </p>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <div className="ov-breakdown" role="region" aria-label={def.label}>
      <div className="ov-bd-head">
        <h4>{def.label} ({when}): {total}</h4>
        <button type="button" className="ov-bd-close" onClick={onClose} aria-label="إغلاق التفاصيل">✕</button>
      </div>
      <p className="ov-bd-help">{def.help} القائمة الأولى: كل {t.rep} وعدده، وتحته {t.units} الذين توزّع عليهم الرقم. القائمة الثانية: الأرقام نفسها حسب {t.unit}، وتحت كل {t.unit} {t.reps}.</p>
      {total === 0 ? <p className="hint">لا يوجد شيء في هذه الفترة.</p> : <div className="ov-bd-cols">{column('rep')}{column('unit')}</div>}
    </div>
  );
}

/** A row of tiles; pressing one opens the rows behind it under the row, pressing it again closes it. */
function TileSet({ id, title, note, defs, when }: { id: string; title: string; note?: string; defs: Def[]; when: string }) {
  const t = useTerms();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<string | null>(null);
  const current = defs.find((d) => d.key === open && d.rows);
  return (
    <section className="card ov-set" aria-labelledby={`ov-set-${id}`}>
      <h3 id={`ov-set-${id}`}>{title}</h3>
      {note && <p className="hint ov-set-note">{note}</p>}
      <div className="tiles">
        {defs.map((d) => {
          const can = !!d.rows;
          const body = (
            <>
              <span className="bar" style={{ background: d.color }} />
              <div className="value" style={{ color: d.value ? undefined : 'var(--text-muted)' }}>{d.value}</div>
              <div className="label">{d.label}</div>
              {d.pct != null && <div className="pct">{d.pct}%</div>}
            </>
          );
          return can ? (
            <button key={d.key} type="button" title={`${d.help} اضغط لعرض من عمل كم ولأي ${t.unit}.`} aria-expanded={open === d.key}
              className={`tile clickable ov-tile${open === d.key ? ' selected' : ''}`} onClick={() => setOpen(open === d.key ? null : d.key)}>
              {body}
            </button>
          ) : (
            <div key={d.key} className="tile" title={d.help}>{body}</div>
          );
        })}
      </div>
      <AnimatePresence initial={false}>
        {current && (
          <motion.div key={current.key} initial={reduce ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} style={{ overflow: 'hidden' }}>
            <Breakdown def={current} when={when} t={t} onClose={() => setOpen(null)} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/**
 * The overview's three number sets, as on the original dashboard: new leads (by source, with the count per unit or
 * campaign), the period's bookings and visits, and what the calls came to. Every number opens who did it, for which unit.
 */
export function OverviewTileSets({ day, doctorId, campaignId, onPickDoctor, onPickCampaign }: {
  day: DaySets; doctorId: string; campaignId: string; onPickDoctor: (id: string) => void; onPickCampaign: (id: string) => void;
}) {
  const t = useTerms();
  const lt = day.leadsToday;
  const a = day.activity;
  const p = lt.period;
  const when = !p?.isRange ? 'اليوم' : p.from && p.to ? `من ${p.from} إلى ${p.to}` : p.from ? `من ${p.from}` : `حتى ${p.to}`;
  const noUnit = `دون ${t.unit}`;
  const unitOf = (g: Group) => (g.name === noUnit ? noUnit : `لـ${g.name}`);

  // ── new leads
  const arrivalHelp: Record<string, string> = {
    total: `كل ${t.lead} جديد دخل النظام في الفترة من أي مصدر، بيوم دخوله لا بيوم العمل عليه.`,
    link: `${t.leads} سجّلت بنفسها من رابط الإعلان الخاص بـ${t.unit}.`,
    sheet: `${t.leads} قرأها النظام تلقائيًا من شيت جوجل المربوط.`,
    rep: `${t.leads} أضافها ${t.reps} بأنفسهم من التطبيق.`,
    upload: `${t.leads} جاءت من ملف Excel رفعته الإدارة.`,
    import: `${t.leads} استُوردت من النظام القديم.`,
    manual: `${t.leads} أضافتها الإدارة من لوحة التحكم.`,
    returned: `أشخاص سجّلوا مجددًا وأرقامهم موجودة في النظام من قبل. إذا سجّلوا في حملة أخرى، أو في الحملة نفسها بعد حجز أو إغلاق أو بعد 30 يومًا، يُنشأ لهم ${t.lead} جديد برقم نسخة (v2، v3…) في حملة التسجيل، وتبقى نسخهم السابقة في مكانها. وما عدا ذلك يُحسب التسجيل فقط.`,
    registrations: `كل من سجّل في الفترة: الجديد والمسترجع. وهذا هو الرقم الأقرب إلى عدد الإعلانات.`,
  };
  const arrivalDescribe = (side: 'rep' | 'unit', g: Group) => {
    if (side === 'rep') {
      if (g.unowned) return `${g.n} ${t.lead} جديد ما زال في ${t.pool} لدى ${g.under.size} ${t.unit}، لم يسحبه أحد.`;
      return `${g.name} سحب ${g.n} ${t.lead} من ${g.under.size} ${t.unit}${g.called ? `، وتواصل مع ${g.called} منهم` : '، ولم يتواصل مع أحد منهم بعد'}.`;
    }
    const taken = g.n - g.unownedN;
    return `${g.n} ${t.lead} جديد ${unitOf(g)}: ${taken ? `سحب منهم ${t.reps} ${taken}${g.called ? ` وتم التواصل مع ${g.called}` : ''}` : 'لم يُسحب منهم أحد'}${g.unownedN ? `، و${g.unownedN} ما زالوا في ${t.pool}` : ''}.`;
  };
  const arrivalRows = lt.detail ?? null;
  const arrivalDef = (key: string, value: number, label: string, color: string, rows: DetailRow[] | null, pct: number | null): Def => ({
    key, value, label, pct, color: value ? color : QUIET, rows, help: arrivalHelp[key] ?? '', unowned: `في ${t.pool}، لم يسحبها أحد`, describe: arrivalDescribe,
  });
  const returned = lt.returned ?? 0;
  const arrivals: Def[] = [];
  if (returned) arrivals.push(arrivalDef('registrations', lt.total + returned, 'إجمالي التسجيلات', 'var(--heading)', null, null));
  arrivals.push(arrivalDef('total', lt.total, 'إجمالي الجديد', 'var(--heading)', arrivalRows, returned ? pctOf(lt.total, lt.total + returned) : null));
  if (returned) arrivals.push(arrivalDef('returned', returned, 'مسترجع', 'var(--warning)', null, pctOf(returned, lt.total + returned)));
  for (const k of [...SOURCE_ALWAYS, ...SOURCE_MORE]) {
    const n = lt.bySource[k] || 0;
    if (!SOURCE_ALWAYS.includes(k) && !n) continue;
    arrivals.push(arrivalDef(k, n, (k === 'link' ? `من نموذج ${withAl(t.unit)}` : SOURCE_LABEL[k] ?? k), SOURCE_COLOR[k] ?? 'var(--text-muted)', arrivalRows ? arrivalRows.filter((r) => r.kind === k) : null, pctOf(n, lt.total)));
  }

  // ── bookings and visits
  const v = a.visits;
  const d = a.detail;
  const visitRows = (pick: (s: string) => boolean) => (d ? d.visits.filter((r) => pick(String(r.status))) : null);
  const visitWord: Record<string, string> = { total: `موعد ${t.visit}`, examined: `${t.visit} تم`, noShow: 'زيارة لم يحضرها', unrecorded: 'زيارة لم تُسجّل نتيجتها', cancelled: `${t.booking} أُلغي` };
  const visitDescribe = (key: string) => (side: 'rep' | 'unit', g: Group) => side === 'rep'
    ? `${g.n} ${visitWord[key]} من ${t.bookings} ${g.name}، لدى ${g.under.size} ${t.unit}.`
    : `${g.n} ${visitWord[key]} ${unitOf(g)}، من ${t.bookings} ${g.under.size} ${t.rep}.`;
  const visitDef = (key: string, value: number, label: string, color: string, rows: DetailRow[] | null, help: string): Def => ({
    key, value, label, pct: key === 'total' ? null : pctOf(value, v.total), color: value ? color : QUIET, rows, help, unowned: `دون ${t.rep}`, describe: visitDescribe(key),
  });
  const activity: Def[] = [
    {
      key: 'made', value: a.bookingsMade, pct: null, color: a.bookingsMade ? 'var(--accent)' : QUIET, rows: d ? d.made : null, unowned: `دون ${t.rep}`,
      label: a.bookingsMadeCancelled ? `${t.bookings} تمت — ${a.bookingsMadeCancelled} منها أُلغي لاحقًا` : `${t.bookings} تمت`,
      help: `${t.bookings} سجّلها ${t.reps} في الفترة، بيوم تسجيلها لا بيوم الزيارة، ومحسوبة على من حجز.`,
      describe: (side, g) => side === 'rep'
        ? `${g.name} سجّل ${g.n} ${t.booking} لدى ${g.under.size} ${t.unit}${g.cancelled ? `، أُلغي منها ${g.cancelled} لاحقًا` : ''}.`
        : `${g.n} ${t.booking} ${unitOf(g)}، سجّلها ${g.under.size} ${t.rep}${g.cancelled ? `، أُلغي منها ${g.cancelled}` : ''}.`,
    },
    visitDef('total', v.total, `مواعيد ${t.visit} في الفترة`, 'var(--heading)', visitRows(() => true), `كل زيارة موعدها داخل الفترة أيًا كان وقت حجزها: ما تم وما لم يحضر وما لم يُسجّل وما أُلغي.`),
    visitDef('examined', v.examined, t.attended, 'var(--violet)', visitRows((s) => s === 'examined'), `زيارات موعدها في الفترة وسُجّل عليها «${t.attended}». النسبة من كل مواعيد الفترة.`),
    visitDef('noShow', v.noShow, 'لم يحضر', 'var(--critical)', visitRows((s) => s === 'no_show'), 'زيارات موعدها في الفترة وسُجّل عليها «لم يحضر». النسبة من كل مواعيد الفترة.'),
    visitDef('unrecorded', v.unrecorded, 'لم تُسجّل نتيجتها بعد', 'var(--warning)', visitRows((s) => !['examined', 'no_show', 'cancelled'].includes(s)), `زيارات موعدها في الفترة ولم يُسجّل عليها «${t.attended}» ولا «لم يحضر» حتى الآن.`),
    visitDef('cancelled', v.cancelled, 'أُلغيت', 'var(--text-muted)', visitRows((s) => s === 'cancelled'), `زيارات كان موعدها في الفترة وأُلغي ${t.booking}.`),
    {
      key: 'started', value: a.planStarted, pct: pctOf(a.planStarted, v.examined), color: a.planStarted ? 'var(--good)' : QUIET, rows: d ? d.started : null,
      label: `بدأوا ${t.plan}`, unowned: 'غير محسوبة على موظف',
      help: `حالات بدأت ${t.plan} بتاريخ بداية داخل الفترة (من الحسابات). النسبة من ${t.visits} التي تمت، وعليها يُحسب البونص.`,
      describe: (side, g) => side === 'rep'
        ? `${g.name} له ${g.n} حالة بدأت ${t.plan} لدى ${g.under.size} ${t.unit}، ويُحسب عليها البونص.`
        : `${g.n} حالة بدأت ${t.plan} ${unitOf(g)}، وبونصها لـ${g.under.size} موظف.`,
    },
  ];

  // ── call outcomes
  const total = a.outcomesLeads;
  const outcomes: Def[] = OUTCOME_ORDER.map((key) => {
    const n = a.outcomes[key] || 0;
    const label = statusLabel(key, t);
    return {
      key, value: n, label, pct: pctOf(n, total), color: n ? STATUS_COLOR[key] ?? 'var(--text-muted)' : QUIET,
      rows: d ? d.outcomes.filter((r) => r.outcome === key) : null, unowned: `دون ${t.rep}`,
      help: `${t.leads} كانت آخر نتيجة سُجّلت عليها في الفترة «${label}». كل ${t.lead} محسوب مرة واحدة، وعلى من سجّل النتيجة.`,
      describe: (side, g) => side === 'rep'
        ? `${g.name} سجّل «${label}» كآخر نتيجة على ${g.n} ${t.lead} لدى ${g.under.size} ${t.unit}.`
        : `${g.n} ${t.lead} ${unitOf(g)} آخر نتيجة عليهم «${label}»، سجّلها ${g.under.size} ${t.rep}.`,
    };
  });

  // ── arrivals per unit, or per campaign once a unit is picked
  const byCampaign = (lt.byCampaign ?? []).filter((c) => !doctorId || String(c.doctorId) === doctorId);
  const showCampaigns = !!doctorId;
  const chips = showCampaigns
    ? byCampaign.map((c) => ({ id: String(c.campaignId), name: c.campaignName, n: c.n, back: c.returned ?? 0, active: String(c.campaignId) === campaignId }))
    : lt.byDoctor.map((c) => ({ id: String(c.doctorId), name: c.doctorName || noUnit, n: c.n, back: c.returned ?? 0, active: false }));

  return (
    <div className="ov-sets">
      <section className="card ov-set" aria-labelledby="ov-set-chips">
        <div className="ov-set-row">
          <h3 id="ov-set-chips">{t.leads} دخلت {when} حسب {showCampaigns ? t.campaign : t.unit}</h3>
          {showCampaigns && <button type="button" className="ov-chip-back" onClick={() => onPickDoctor('')}>كل {t.units}</button>}
        </div>
        <p className="hint ov-set-note">
          {showCampaigns
            ? `عدد ${t.leads} الجديدة لكل ${t.campaign} من ${t.campaigns} هذا ${t.unit}. اضغط على ${t.campaign} لتصفية الصفحة بها.`
            : `عدد ${t.leads} الجديدة لكل ${t.unit}. اضغط على ${t.unit} لعرض ${t.campaigns} الخاصة به وتصفية الصفحة به.`}
        </p>
        {chips.length === 0 ? <p className="hint">لم يدخل أي {t.lead} في هذه الفترة.</p> : (
          <div className="ov-chips">
            {chips.map((c) => (
              <button key={c.id} type="button" aria-pressed={c.active} className={`ov-chip${c.active ? ' active' : ''}`}
                onClick={() => (showCampaigns ? onPickCampaign(c.active ? '' : c.id) : onPickDoctor(c.id))}>
                <span>{c.name}</span><b>{c.n + c.back}</b>
                {c.back > 0 && <small className="ov-chip-back-n" title={`${c.n} جديد و${c.back} مسترجع`}>{c.n} جديد · {c.back} مسترجع</small>}
              </button>
            ))}
          </div>
        )}
      </section>
      <TileSet id="arrivals" title={`${t.leads} جديدة دخلت النظام ${when}`} defs={arrivals} when={when}
        note={`بيوم دخولها ومن أي مصدر. اضغط على أي رقم لعرض من سحبها ولأي ${t.unit}.`} />
      <TileSet id="activity" title={`${t.bookings} و${t.visits} ${when}`} defs={activity} when={when}
        note={`${t.bookings} بيوم تسجيلها، و${t.visits} بيوم الموعد نفسه، وتتبع التصفية أعلاه. اضغط على أي رقم لعرض من عمل كم ولأي ${t.unit}.`} />
      <TileSet id="outcomes" title={`نتائج المكالمات ${when}`} defs={outcomes} when={when}
        note={total ? `${total} ${t.lead} سُجّلت عليهم نتيجة في الفترة، وكل ${t.lead} محسوب مرة واحدة بآخر نتيجة سُجّلت عليه.` : `لم تُسجّل نتائج في هذه الفترة. كل ${t.lead} يُحسب مرة واحدة بآخر نتيجة سُجّلت عليه.`} />
    </div>
  );
}

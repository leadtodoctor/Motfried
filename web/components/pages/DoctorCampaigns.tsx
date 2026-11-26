'use client';

import { motion, useReducedMotion } from 'motion/react';

export interface DoctorCampaignRow {
  campaignId: number;
  name: string;
  sheets: string[];
  leads: number;
  booked: number;
  examined: number;
  noShow: number;
  plans: number;
  won: number;
  statuses: { id: number; label: string; color: string | null; count: number }[];
}

const EASE = [0.23, 1, 0.32, 1] as const;
const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : undefined);

/**
 * A doctor's results split by campaign (and the sheet each came from): leads, bookings, examinations, plans started,
 * no-shows, successes and the company's own statuses. Used by the doctor report and the doctor's own page.
 */
export function DoctorCampaigns({ rows, title = 'النتائج حسب الحملة', words }: { rows: DoctorCampaignRow[]; title?: string; words?: { examined?: string; plan?: string } }) {
  const reduce = useReducedMotion();
  const examinedWord = words?.examined ?? 'تم الكشف';
  const planWord = words?.plan ?? 'بدأوا الخطة';
  const showWon = rows.some((r) => r.won > 0);
  const total = rows.reduce(
    (a, r) => ({ leads: a.leads + r.leads, booked: a.booked + r.booked, examined: a.examined + r.examined, plans: a.plans + r.plans, noShow: a.noShow + r.noShow, won: a.won + r.won }),
    { leads: 0, booked: 0, examined: 0, plans: 0, noShow: 0, won: 0 },
  );
  const max = Math.max(1, ...rows.map((r) => r.leads));

  return (
    <section className="card dc">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>لا توجد ليدز من أي حملة في هذه الفترة.</p>
      ) : (
        <div className="dc-list">
          {rows.map((r, i) => (
            <motion.div
              key={r.campaignId}
              className="dc-row"
              initial={reduce ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: Math.min(i, 10) * 0.05, ease: EASE }}
            >
              <div className="dc-head">
                <div className="dc-name">
                  <b>{r.name}</b>
                  {r.sheets.length > 0 && <small>المصدر: {r.sheets.join('، ')}</small>}
                </div>
                <div className="dc-bar" aria-hidden="true">
                  <motion.span initial={reduce ? false : { width: 0 }} animate={{ width: `${(r.leads / max) * 100}%` }} transition={{ duration: 0.7, delay: 0.1 + Math.min(i, 10) * 0.05, ease: EASE }} />
                </div>
              </div>
              <div className="dc-stats">
                <Stat label="الليدز" value={r.leads} />
                <Stat label="حجزوا" value={r.booked} sub={pct(r.booked, r.leads)} />
                <Stat label={examinedWord} value={r.examined} sub={pct(r.examined, r.booked)} tone="teal" />
                <Stat label={planWord} value={r.plans} sub={pct(r.plans, r.examined)} tone="violet" />
                <Stat label="لم يحضروا" value={r.noShow} tone="red" />
                {showWon && <Stat label="تم بنجاح" value={r.won} tone="blue" />}
              </div>
              {r.statuses.length > 0 && (
                <div className="dc-chips">
                  {r.statuses.map((s) => (
                    <span key={s.id} className="dc-chip" style={{ ['--c' as string]: s.color ?? '#7c3aed' }}>
                      <i />
                      {s.label} <b>{fmt(s.count)}</b>
                    </span>
                  ))}
                </div>
              )}
            </motion.div>
          ))}
          {rows.length > 1 && (
            <div className="dc-total">
              <b>الإجمالي</b>
              <span>{fmt(total.leads)} ليد</span>
              <span>{fmt(total.booked)} حجز</span>
              <span>{fmt(total.examined)} {examinedWord}</span>
              <span>{fmt(total.plans)} {planWord}</span>
              {showWon && <span>{fmt(total.won)} تم بنجاح</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: string }) {
  return (
    <div className={`dc-stat${tone ? ` ${tone}` : ''}`}>
      <small>{label}</small>
      <b>{fmt(value)}</b>
      {sub && <span>{sub}</span>}
    </div>
  );
}

'use client';

import { motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';

export interface UsageData {
  plan: { name: string; status: string } | null;
  lines: { key: 'users' | 'doctors' | 'campaigns' | 'sheets'; used: number; limit: number | null }[];
}

const EASE = [0.23, 1, 0.32, 1] as const;

const ICONS: Record<string, JSX.Element> = {
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M16 5.2a3 3 0 0 1 0 5.6M18 19a5 5 0 0 0-2.6-4.4" /></>,
  doctors: <><path d="M6 3v5a4 4 0 0 0 8 0V3" /><path d="M10 12v2a5 5 0 0 0 10 0v-2" /><circle cx="20" cy="10" r="2" /></>,
  campaigns: <><path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" /></>,
  sheets: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 9h16M4 15h16M10 3v18" /></>,
};

/**
 * What the company's plan allows on the accounts page: accounts, doctors, campaigns and Google sheet links, each with
 * how many are used and how many are left.
 */
export function UsagePanel({ data, words }: { data: UsageData; words: { units: string; campaigns: string } }) {
  const reduce = useReducedMotion();
  const label: Record<string, string> = { users: 'الحسابات', doctors: words.units, campaigns: words.campaigns, sheets: 'ربط Google Sheet' };

  return (
    <section className="us">
      <div className="us-head">
        <div>
          <h3>حدود الباقة</h3>
          <p>{data.plan ? <>باقتك الحالية: <b>{data.plan.name}</b></> : 'لا توجد باقة مفعّلة حاليًا.'}</p>
        </div>
        <Link href="/billing" className="btn us-upgrade">الاشتراك والترقية</Link>
      </div>

      <div className="us-grid">
        {data.lines.map((l, i) => {
          const unlimited = l.limit == null;
          const ratio = unlimited ? 0 : l.limit === 0 ? 1 : Math.min(1, l.used / l.limit!);
          const left = unlimited ? null : Math.max(0, l.limit! - l.used);
          const tone = unlimited ? 'ok' : ratio >= 1 ? 'full' : ratio >= 0.8 ? 'near' : 'ok';
          return (
            <motion.div
              key={l.key}
              className={`us-card ${tone}`}
              initial={reduce ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: i * 0.05, ease: EASE }}
            >
              <div className="us-top">
                <span className="us-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{ICONS[l.key]}</svg>
                </span>
                <span className="us-label">{label[l.key]}</span>
              </div>
              <div className="us-num">
                <b>{l.used.toLocaleString('en-US')}</b>
                <span>/ {unlimited ? 'دون حد' : l.limit!.toLocaleString('en-US')}</span>
              </div>
              <div className="us-bar" aria-hidden="true">
                <motion.span initial={reduce ? false : { width: 0 }} animate={{ width: unlimited ? '100%' : `${ratio * 100}%` }} transition={{ duration: 0.7, delay: 0.1 + i * 0.05, ease: EASE }} />
              </div>
              <small className="us-left">
                {unlimited ? 'غير محدود في باقتك' : left === 0 ? 'وصلت إلى الحد الأقصى' : `متبقٍ ${(left ?? 0).toLocaleString('en-US')}`}
              </small>
            </motion.div>
          );
        })}
      </div>
    </section>
  );
}

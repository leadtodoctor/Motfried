'use client';

import { motion, useReducedMotion } from 'motion/react';

/**
 * Envelope badge for the email screens: the outline draws itself in, a soft ring breathes behind it and, when `unread`,
 * a dot pops onto the corner. Pure SVG (no icon font), so it renders the same on every device; still under reduced motion.
 */
export function MailIcon({ unread = false }: { unread?: boolean }) {
  const reduce = useReducedMotion();
  const draw = (delay: number) =>
    reduce ? { initial: false as const } : { initial: { pathLength: 0, opacity: 0 }, animate: { pathLength: 1, opacity: 1 }, transition: { duration: 0.7, delay, ease: [0.23, 1, 0.32, 1] as const } };

  return (
    <motion.span
      className="mail-icon"
      aria-hidden="true"
      initial={reduce ? false : { scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
    >
      {!reduce && (
        <motion.span
          className="mail-icon-ring"
          animate={{ scale: [1, 1.35], opacity: [0.45, 0] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut', delay: 0.9 }}
        />
      )}
      <motion.svg
        viewBox="0 0 32 32"
        width="34"
        height="34"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        animate={reduce ? undefined : { y: [0, -2.5, 0] }}
        transition={reduce ? undefined : { duration: 3, repeat: Infinity, ease: 'easeInOut', delay: 1 }}
      >
        <motion.rect x="4" y="7" width="24" height="18" rx="3.5" {...draw(0.15)} />
        <motion.path d="M5.5 9.5 16 17l10.5-7.5" {...draw(0.45)} />
      </motion.svg>
      {unread && (
        <motion.span
          className="mail-icon-dot"
          initial={reduce ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 500, damping: 14, delay: 0.85 }}
        />
      )}
    </motion.span>
  );
}

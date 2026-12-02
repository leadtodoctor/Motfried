'use client';

import { motion, useReducedMotion } from 'motion/react';

const GRID = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => ({ r, c }))).filter(({ r, c }) => !(r === 0 && c === 2));
const at = (r: number, c: number) => ({ x: 44 + c * 56, y: 68 + r * 56 });

/**
 * The homepage's one moment of motion: the mark builds itself. Eight dots settle into their grid, then the ninth
 * appears in its place like the others, leaves the grid, grows and lights up: the one that stands apart.
 */
export function BrandMark() {
  const reduce = useReducedMotion();
  const slot = at(0, 2);
  const out = { x: 170, y: 38 };
  return (
    <svg className="landing-mark" viewBox="0 0 220 220" role="img" aria-label="شعار متفرّد: ثماني نقاط في صفوف ونقطة واحدة خرجت منها">
      {GRID.map(({ r, c }, i) => {
        const p = at(r, c);
        return (
          <motion.circle
            key={`${r}-${c}`}
            cx={p.x}
            cy={p.y}
            r={15}
            fill="#c4b5fd"
            initial={reduce ? false : { scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.15 + i * 0.07, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
          />
        );
      })}
      <motion.circle
        r={24}
        fill="#7c3aed"
        initial={reduce ? false : { cx: slot.x, cy: slot.y, scale: 0.62, opacity: 0 }}
        animate={reduce ? { cx: out.x, cy: out.y, scale: 1, opacity: 1 } : { cx: [slot.x, slot.x, out.x, out.x], cy: [slot.y, slot.y, out.y, out.y], scale: [0.62, 0.62, 1.25, 1], opacity: [0, 1, 1, 1] }}
        transition={{ delay: 0.75, duration: 1.3, times: [0, 0.25, 0.7, 1], ease: [0.65, 0, 0.35, 1] }}
        cx={out.x}
        cy={out.y}
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      />
    </svg>
  );
}

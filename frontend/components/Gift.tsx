'use client';

import { motion } from 'framer-motion';

/** Vector gift box. `open` lifts the lid. */
export function GiftSvg({
  body = 'var(--coral)',
  ribbon = 'var(--gold)',
  open = false,
  size = 120,
}: {
  body?: string;
  ribbon?: string;
  open?: boolean;
  size?: number;
}) {
  const stroke = 'var(--fg)';
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" style={{ overflow: 'visible' }}>
      <rect x="16" y="52" width="88" height="58" rx="6" fill={body} stroke={stroke} strokeWidth="3" strokeOpacity=".85" />
      <rect x="54" y="52" width="12" height="58" fill={ribbon} />
      <motion.g
        animate={open ? { y: -34, rotate: -14, x: -8 } : { y: 0, rotate: 0, x: 0 }}
        transition={{ type: 'spring', stiffness: 160, damping: 12 }}
        style={{ transformOrigin: '60px 52px' }}
      >
        <rect x="10" y="36" width="100" height="20" rx="6" fill={body} stroke={stroke} strokeWidth="3" strokeOpacity=".85" />
        <rect x="54" y="36" width="12" height="20" fill={ribbon} />
        <path d="M60 36 C42 8 20 22 40 36 Z" fill={ribbon} stroke={stroke} strokeWidth="2.5" strokeOpacity=".85" />
        <path d="M60 36 C78 8 100 22 80 36 Z" fill={ribbon} stroke={stroke} strokeWidth="2.5" strokeOpacity=".85" />
        <circle cx="60" cy="36" r="6" fill={ribbon} stroke={stroke} strokeWidth="2.5" strokeOpacity=".85" />
      </motion.g>
    </svg>
  );
}

const FLOATERS = [
  { x: '6%', y: '18%', s: 84, body: 'var(--coral)', ribbon: 'var(--gold)', d: 7, r: -12 },
  { x: '86%', y: '12%', s: 96, body: 'var(--mint)', ribbon: 'var(--coral)', d: 8.5, r: 10 },
  { x: '78%', y: '62%', s: 70, body: 'var(--gold)', ribbon: 'var(--coral)', d: 6.5, r: -8 },
  { x: '10%', y: '66%', s: 64, body: 'var(--mint)', ribbon: 'var(--gold)', d: 9, r: 14 },
];

/** Decorative drifting gifts. Static when reduced motion is on (handled by MotionConfig). */
export function FloatingGifts() {
  return (
    <div className="pointer-events-none absolute inset-0 hidden overflow-hidden sm:block" aria-hidden="true">
      {FLOATERS.map((f, i) => (
        <motion.div
          key={i}
          className="absolute opacity-90"
          style={{ left: f.x, top: f.y, rotate: f.r }}
          animate={{ y: [0, -18, 0], rotate: [f.r, f.r + 6, f.r] }}
          transition={{ duration: f.d, repeat: Infinity, ease: 'easeInOut' }}
        >
          <GiftSvg size={f.s} body={f.body} ribbon={f.ribbon} />
        </motion.div>
      ))}
    </div>
  );
}

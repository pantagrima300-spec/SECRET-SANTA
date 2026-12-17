import confetti from 'canvas-confetti';

const reduced = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'reduced');

/** Festive burst. Fewer particles on small screens; skipped entirely for reduced motion. */
export function celebrate(intensity: 'big' | 'small' = 'big') {
  if (reduced()) return;
  const small = window.innerWidth < 640;
  const colors = ['#F5C542', '#FF4D6D', '#38F2AF', '#FFFFFF'];
  const count = (intensity === 'big' ? 160 : 70) * (small ? 0.6 : 1);
  confetti({ particleCount: Math.round(count), spread: 80, startVelocity: 45, origin: { y: 0.65 }, colors, disableForReducedMotion: true });
  if (intensity === 'big') {
    setTimeout(() => confetti({ particleCount: 60, angle: 60, spread: 60, origin: { x: 0, y: 0.7 }, colors }), 180);
    setTimeout(() => confetti({ particleCount: 60, angle: 120, spread: 60, origin: { x: 1, y: 0.7 }, colors }), 320);
  }
}

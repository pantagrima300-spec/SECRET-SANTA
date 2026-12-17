'use client';

import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info } from 'lucide-react';

type Theme = 'midnight' | 'candy';
interface Settings {
  theme: Theme;
  snow: boolean;
  reduceMotion: boolean;
  setTheme: (t: Theme) => void;
  setSnow: (b: boolean) => void;
  setReduceMotion: (b: boolean) => void;
  /** True when motion should be off (OS preference or the in-app switch). */
  motionOff: boolean;
}
const SettingsCtx = createContext<Settings | null>(null);
export const useSettings = () => {
  const c = useContext(SettingsCtx);
  if (!c) throw new Error('useSettings outside Providers');
  return c;
};

type ToastKind = 'ok' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}
const ToastCtx = createContext<(text: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function Providers({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('midnight');
  const [snow, setSnowState] = useState(true);
  const [reduceMotion, setReduceState] = useState(false);
  const [osReduced, setOsReduced] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const t = localStorage.getItem('sss:theme');
    if (t === 'midnight' || t === 'candy') setThemeState(t);
    const s = localStorage.getItem('sss:snow');
    if (s !== null) setSnowState(s === '1');
    setReduceState(localStorage.getItem('sss:reduce') === '1');
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const upd = () => setOsReduced(mq.matches);
    upd();
    mq.addEventListener('change', upd);
    return () => mq.removeEventListener('change', upd);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.motion = reduceMotion || osReduced ? 'reduced' : 'full';
  }, [theme, reduceMotion, osReduced]);

  const toast = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);

  const value = useMemo<Settings>(
    () => ({
      theme,
      snow,
      reduceMotion,
      motionOff: reduceMotion || osReduced,
      setTheme: (t) => {
        setThemeState(t);
        localStorage.setItem('sss:theme', t);
      },
      setSnow: (b) => {
        setSnowState(b);
        localStorage.setItem('sss:snow', b ? '1' : '0');
      },
      setReduceMotion: (b) => {
        setReduceState(b);
        localStorage.setItem('sss:reduce', b ? '1' : '0');
      },
    }),
    [theme, snow, reduceMotion, osReduced],
  );

  const Icon = { ok: CheckCircle2, error: AlertTriangle, info: Info };
  return (
    <SettingsCtx.Provider value={value}>
      <ToastCtx.Provider value={toast}>
        <MotionConfig reducedMotion={value.motionOff ? 'always' : 'user'}>
          {children}
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4" aria-live="polite">
            <AnimatePresence>
              {toasts.map((t) => {
                const I = Icon[t.kind];
                return (
                  <motion.div
                    key={t.id}
                    initial={{ y: 20, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ opacity: 0 }}
                    role={t.kind === 'error' ? 'alert' : 'status'}
                    className="card pointer-events-auto flex max-w-md items-start gap-2 px-4 py-3 text-sm"
                    style={{ background: 'var(--bg-2)', borderColor: t.kind === 'error' ? 'var(--coral)' : undefined }}
                  >
                    <I size={18} className={t.kind === 'error' ? 'text-coral' : t.kind === 'ok' ? 'text-mint' : 'text-gold'} />
                    <span>{t.text}</span>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </MotionConfig>
      </ToastCtx.Provider>
    </SettingsCtx.Provider>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Gift, Moon, Snowflake, Sun, Wind } from 'lucide-react';
import { useSettings } from './Providers';
import { Snowfall } from './Snowfall';
import { getEnvStatus, type EnvStatus } from '@/lib/service';

export function EnvBadge({ compact = false }: { compact?: boolean }) {
  const [env, setEnv] = useState<EnvStatus | null>(null);
  useEffect(() => setEnv(getEnvStatus()), []);
  if (!env) return null;
  const colour = env.mode === 'aws' ? 'var(--mint-ink)' : env.mode === 'emulator' ? 'var(--coral-ink)' : 'var(--gold-ink)';
  return (
    <span
      title={env.detail}
      className="chip"
      style={{ color: colour, borderColor: 'currentColor' }}
      data-testid="env-badge"
    >
      <span className="inline-block h-2 w-2 rounded-full" style={{ background: 'currentColor' }} />
      {env.label}
      {!compact && <span className="hidden font-normal text-muted sm:inline"> · {env.detail}</span>}
    </span>
  );
}

export function Controls() {
  const { theme, setTheme, snow, setSnow, reduceMotion, setReduceMotion, motionOff } = useSettings();
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        className="btn btn-sm"
        onClick={() => setSnow(!snow)}
        aria-pressed={snow}
        aria-label="Toggle snowfall"
        title={motionOff ? 'Snowfall is off while reduced motion is on' : 'Toggle snowfall'}
      >
        <Snowflake size={16} className={snow && !motionOff ? 'text-mint' : ''} />
      </button>
      <button
        className="btn btn-sm"
        onClick={() => setReduceMotion(!reduceMotion)}
        aria-pressed={reduceMotion}
        aria-label="Reduce motion"
        title="Reduce motion"
      >
        <Wind size={16} className={reduceMotion ? 'text-coral' : ''} />
      </button>
      <button
        className="btn btn-sm"
        onClick={() => setTheme(theme === 'midnight' ? 'candy' : 'midnight')}
        aria-label={`Switch to ${theme === 'midnight' ? 'Candy Cane Pop (light)' : 'Cozy Midnight (dark)'} theme`}
      >
        {theme === 'midnight' ? <Sun size={16} /> : <Moon size={16} />}
        <span className="hidden sm:inline">{theme === 'midnight' ? 'Candy Cane' : 'Midnight'}</span>
      </button>
    </div>
  );
}

export function Nav() {
  return (
    <header className="relative z-20 mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-4">
      <Link href="/" className="flex min-w-0 items-center gap-2 font-display text-[15px] font-extrabold sm:text-lg">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-coral text-white">
          <Gift size={20} />
        </span>
        <span>
          SecretSanta<span className="text-gold">, Sorted</span>
        </span>
      </Link>
      <Controls />
    </header>
  );
}

export function Footer() {
  return (
    <footer className="relative z-10 mx-auto mt-16 flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 pb-10 text-sm text-muted">
      <span>Less organising. More surprising. Zero matching drama.</span>
      <EnvBadge />
    </footer>
  );
}

export function Shell({ children, bare = false }: { children: React.ReactNode; bare?: boolean }) {
  return (
    <div className="relative min-h-dvh">
      <Snowfall />
      {!bare && <Nav />}
      <main className="relative z-10">{children}</main>
      {!bare && <Footer />}
    </div>
  );
}

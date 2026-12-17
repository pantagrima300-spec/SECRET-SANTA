'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, EyeOff, GitBranch, Gift, PartyPopper, ShieldCheck, Users, Wand2, Network } from 'lucide-react';
import { Shell } from '@/components/Chrome';
import { FloatingGifts, GiftSvg } from '@/components/Gift';
import { useToast } from '@/components/Providers';
import { createDemoRoom } from '@/lib/demo';
import { getRecentRooms, getOrganiserKey } from '@/lib/keys';

const STEPS = [
  { icon: Users, title: 'Gather the crew', text: 'Add participants, emoji avatars, group tags and wishlists. Set a budget and a date.' },
  { icon: Network, title: 'Draw the lines', text: 'Mark who must not match. One-way or both ways. The draw never quietly drops a rule.' },
  { icon: PartyPopper, title: 'Draw & reveal', text: 'Validate, draw, lock. Everyone gets a private link and a gift-box reveal. No accounts.' },
];

const FEATURES = [
  { icon: ShieldCheck, title: 'Constraint-aware draw', text: 'Backtracking solver with an exact feasibility check, and every result is re-validated independently.', tone: 'text-mint' },
  { icon: GitBranch, title: 'Minimal-change dropout repair', text: 'When someone withdraws, only the affected links change. If that is impossible, you get an honest explanation.', tone: 'text-gold' },
  { icon: EyeOff, title: 'Private reveal links', text: '256-bit tokens, stored hashed, revocable. A link shows one recipient and nothing else.', tone: 'text-coral' },
  { icon: Wand2, title: 'Wishlists that help', text: 'Categories, custom ideas and notes. Participants can update their own via their link.', tone: 'text-mint' },
];

export default function Landing() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => setRecent(getRecentRooms().filter((r) => getOrganiserKey(r))), []);

  async function demo() {
    setBusy(true);
    try {
      router.push(`/room/${await createDemoRoom()}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create demo room.', 'error');
      setBusy(false);
    }
  }

  return (
    <Shell>
      <section className="relative mx-auto max-w-6xl px-4 pb-16 pt-10 sm:pt-20">
        <FloatingGifts />
        <div className="relative mx-auto max-w-3xl text-center">
          <motion.span initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="chip mb-5">
            <Gift size={14} /> Winter Hacks 2026
          </motion.span>
          <motion.h1
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="text-balance text-5xl font-extrabold leading-[1.02] sm:text-7xl"
          >
            Secret Santa,
            <br />
            <span className="text-gold">minus the drama.</span>
          </motion.h1>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }} className="mx-auto mt-6 max-w-xl text-lg text-muted">
            Exclusions, budgets, private reveals, and a repair engine that fixes a dropout without redrawing everyone.
          </motion.p>
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }} className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/new" className="btn btn-primary text-base">
              Create a Room <ArrowRight size={18} />
            </Link>
            <button className="btn" onClick={demo} disabled={busy}>
              {busy ? 'Setting up…' : 'Try a demo room'}
            </button>
            <Link href="/lab" className="btn">
              Dropout Lab
            </Link>
          </motion.div>
          <div className="mt-10 flex justify-center sm:hidden">
            <GiftSvg size={110} />
          </div>
        </div>

        {recent.length > 0 && (
          <div className="relative mx-auto mt-10 max-w-xl">
            <p className="mb-2 text-center text-sm text-muted">Your rooms on this device</p>
            <div className="flex flex-wrap justify-center gap-2">
              {recent.map((r) => (
                <Link key={r} href={`/room/${r}`} className="chip">
                  {r.slice(0, 10)}…
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10" aria-labelledby="how">
        <h2 id="how" className="mb-8 text-center text-3xl font-extrabold sm:text-4xl">
          How it works
        </h2>
        <div className="grid gap-5 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <motion.div key={s.title} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.1 }} className="card p-6">
              <div className="mb-4 flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-gold font-display text-lg font-extrabold text-[var(--on-accent)]">{i + 1}</span>
                <s.icon className="text-mint" />
              </div>
              <h3 className="text-xl font-bold">{s.title}</h3>
              <p className="mt-2 text-muted">{s.text}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10" aria-labelledby="features">
        <h2 id="features" className="mb-8 text-center text-3xl font-extrabold sm:text-4xl">
          Not just a name picker
        </h2>
        <div className="grid gap-5 sm:grid-cols-2">
          {FEATURES.map((f, i) => (
            <motion.div key={f.title} initial={{ opacity: 0, scale: 0.97 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ delay: i * 0.07 }} whileHover={{ y: -4 }} className="card flex gap-4 p-6">
              <f.icon className={`mt-1 shrink-0 ${f.tone}`} size={28} />
              <div>
                <h3 className="text-xl font-bold">{f.title}</h3>
                <p className="mt-1 text-muted">{f.text}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </section>
    </Shell>
  );
}

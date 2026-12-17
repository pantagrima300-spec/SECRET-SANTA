'use client';

import { use, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarDays, EyeOff, Gift, Pencil, Wallet, Lock } from 'lucide-react';
import { Shell } from '@/components/Chrome';
import { GiftSvg } from '@/components/Gift';
import { WishlistFields } from '@/components/ParticipantForm';
import { useToast } from '@/components/Providers';
import { getService } from '@/lib/service';
import { celebrate } from '@/lib/confetti';
import { ServiceError, type RevealView, type WishlistCategory } from '@shared/types/domain';

type Stage = 'greeting' | 'shaking' | 'revealed';

export default function Reveal({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const svc = useMemo(() => getService(), []);
  const toast = useToast();
  const [view, setView] = useState<RevealView | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [stage, setStage] = useState<Stage>('greeting');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    svc.getReveal(token).then(setView, (e) =>
      setError({ code: e instanceof ServiceError ? e.code : 'INTERNAL', message: e instanceof Error ? e.message : 'Something went wrong.' }),
    );
  }, [svc, token]);

  function open() {
    if (stage !== 'greeting') return;
    setStage('shaking');
    setTimeout(() => {
      setStage('revealed');
      celebrate('big');
    }, 1100);
  }

  if (error)
    return (
      <Shell bare>
        <div className="grid min-h-dvh place-items-center px-6">
          <div className="card max-w-sm p-8 text-center">
            <div className="mb-3 text-5xl" aria-hidden="true">{error.code === 'BAD_STATE' ? '⏳' : '🔒'}</div>
            <h1 className="text-2xl font-extrabold">{error.code === 'BAD_STATE' ? 'Not ready yet' : 'Link not valid'}</h1>
            <p className="mt-2 text-muted">{error.message}</p>
          </div>
        </div>
      </Shell>
    );
  if (!view) return <Shell bare><p className="grid min-h-dvh place-items-center text-muted">Wrapping your gift…</p></Shell>;

  const wl = view.recipient.wishlist;
  const items = [...wl.categories, ...wl.custom];
  const opened = stage === 'revealed';

  return (
    <Shell bare>
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center px-5 pb-10 pt-8 text-center">
        <AnimatePresence mode="wait">
          {!opened ? (
            <motion.div key="pre" exit={{ opacity: 0, scale: 0.9 }} className="flex w-full flex-1 flex-col items-center justify-center">
              <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="chip mb-4">{view.roomTitle}</motion.p>
              <motion.h1 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="text-4xl font-extrabold leading-tight">
                Ho ho hello,
                <br />
                <span className="text-gold">{view.me.name}</span> {view.me.avatar}
              </motion.h1>
              <p className="mt-3 text-muted">Your Secret Santa match is wrapped and waiting.</p>
              <motion.button
                onClick={open}
                aria-label="Open your gift"
                className="mt-8 rounded-3xl p-4"
                whileTap={{ scale: 0.94 }}
                animate={
                  stage === 'shaking'
                    ? { x: [0, -12, 12, -10, 10, -6, 6, 0], rotate: [0, -6, 6, -5, 5, -3, 3, 0] }
                    : { y: [0, -10, 0], rotate: [0, 1.5, -1.5, 0] }
                }
                transition={stage === 'shaking' ? { duration: 0.9 } : { duration: 3, repeat: Infinity, ease: 'easeInOut' }}
              >
                <GiftSvg size={220} open={stage === 'shaking'} />
              </motion.button>
              <p className="mt-4 font-bold text-mint">{stage === 'shaking' ? 'Here it comes…' : 'Tap the gift to open'}</p>
            </motion.div>
          ) : (
            <motion.div key="post" initial="hide" animate="show" variants={{ show: { transition: { staggerChildren: 0.18 } } }} className="w-full space-y-4">
              <motion.p variants={rise} className="text-sm font-bold uppercase tracking-widest text-gold">You are gifting</motion.p>
              <motion.div variants={rise} className="card p-6">
                <div className="mx-auto mb-2 grid h-24 w-24 place-items-center rounded-full bg-[color-mix(in_srgb,var(--fg)_10%,transparent)] text-6xl">{view.recipient.avatar}</div>
                <h2 className="text-4xl font-extrabold" data-testid="recipient-name">{view.recipient.name}</h2>
              </motion.div>

              <motion.div variants={rise} className="card p-5 text-left">
                <h3 className="mb-2 flex items-center gap-2 text-lg font-bold"><Gift size={18} className="text-coral" /> Their wishlist</h3>
                {items.length === 0 && !wl.note ? (
                  <p className="text-sm text-muted">They have not added a wishlist yet. Ask the organiser or pick something thoughtful.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">{items.map((i) => <span key={i} className="chip on">{i}</span>)}</div>
                    {wl.note && <p className="mt-3 text-sm italic">“{wl.note}”</p>}
                  </>
                )}
              </motion.div>

              <motion.div variants={rise} className="grid grid-cols-2 gap-3">
                <div className="card p-4"><Wallet className="mx-auto mb-1 text-gold" size={20} /><p className="text-xs uppercase tracking-wider text-muted">Budget</p><p className="text-xl font-extrabold">{view.currency}{view.budgetCap}</p></div>
                <div className="card p-4"><CalendarDays className="mx-auto mb-1 text-mint" size={20} /><p className="text-xs uppercase tracking-wider text-muted">Exchange</p><p className="text-xl font-extrabold">{new Date(`${view.exchangeDate}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</p></div>
              </motion.div>

              <motion.p variants={rise} className="card flex items-center justify-center gap-2 p-4 font-bold text-coral">
                <Lock size={18} /> Keep it secret!
              </motion.p>

              <motion.div variants={rise} className="flex flex-wrap justify-center gap-2">
                <button className="btn btn-sm" onClick={() => setEditing(true)}><Pencil size={14} /> Update my wishlist</button>
                <button className="btn btn-sm" onClick={() => setStage('greeting')}><EyeOff size={14} /> Hide again</button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {editing && (
          <MyWishlist
            view={view}
            onClose={() => setEditing(false)}
            onSave={async (w) => {
              try {
                setView(await svc.updateOwnWishlist(token, w));
                toast('Wishlist updated. Your Santa will see it.', 'ok');
                setEditing(false);
              } catch (e) {
                toast(e instanceof Error ? e.message : 'Could not save.', 'error');
              }
            }}
          />
        )}
      </div>
    </Shell>
  );
}

const rise = { hide: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0 } };

function MyWishlist({ view, onClose, onSave }: { view: RevealView; onClose: () => void; onSave: (w: { categories: WishlistCategory[]; custom: string[]; note: string }) => void }) {
  const [cats, setCats] = useState<WishlistCategory[]>(view.me.wishlist.categories);
  const [custom, setCustom] = useState(view.me.wishlist.custom.join(', '));
  const [note, setNote] = useState(view.me.wishlist.note);
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 sm:place-items-center" role="dialog" aria-modal="true" aria-label="Update my wishlist">
      <form
        className="card max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-b-none p-5 text-left"
        style={{ background: 'var(--bg-2)' }}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ categories: cats, custom: custom.split(',').map((s) => s.trim()).filter(Boolean), note });
        }}
      >
        <h2 className="text-2xl font-extrabold">My wishlist</h2>
        <p className="text-sm text-muted">Only the person who draws you can see this.</p>
        <WishlistFields cats={cats} setCats={setCats} custom={custom} setCustom={setCustom} note={note} setNote={setNote} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary">Save</button>
        </div>
      </form>
    </div>
  );
}

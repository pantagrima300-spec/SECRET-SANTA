'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Gift } from 'lucide-react';
import { Shell } from '@/components/Chrome';
import { useToast } from '@/components/Providers';
import { getService } from '@/lib/service';
import { saveOrganiserKey } from '@/lib/keys';

export default function NewRoom() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { roomId, organiserKey } = await getService().createRoom({
        title: String(f.get('title') ?? ''),
        description: String(f.get('description') ?? ''),
        exchangeDate: String(f.get('date') ?? ''),
        budgetCap: Number(f.get('budget')),
        currency: String(f.get('currency') ?? '$'),
      });
      saveOrganiserKey(roomId, organiserKey);
      toast('Room created. Add your participants next.', 'ok');
      router.push(`/room/${roomId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the room.');
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="mx-auto max-w-xl px-4 pt-6">
        <form onSubmit={submit} className="card space-y-5 p-6 sm:p-8" aria-describedby={error ? 'err' : undefined}>
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-coral text-white">
              <Gift />
            </span>
            <h1 className="text-3xl font-extrabold">New room</h1>
          </div>
          <div>
            <label className="lbl" htmlFor="title">Room name</label>
            <input id="title" name="title" className="field" required maxLength={60} placeholder="Office Secret Santa" />
          </div>
          <div>
            <label className="lbl" htmlFor="description">Description (optional)</label>
            <textarea id="description" name="description" className="field" rows={2} maxLength={280} placeholder="Rules, theme, where to hand over gifts…" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="lbl" htmlFor="date">Exchange date</label>
              <input id="date" name="date" type="date" className="field" required defaultValue="2026-12-24" />
            </div>
            <div className="grid grid-cols-[4.5rem_1fr] gap-2">
              <div>
                <label className="lbl" htmlFor="currency">Cur.</label>
                <input id="currency" name="currency" className="field" defaultValue="$" maxLength={4} />
              </div>
              <div>
                <label className="lbl" htmlFor="budget">Budget cap</label>
                <input id="budget" name="budget" type="number" min={1} step="any" className="field" required defaultValue={25} />
              </div>
            </div>
          </div>
          {error && (
            <p id="err" role="alert" className="text-sm font-semibold text-coral">
              {error}
            </p>
          )}
          <button className="btn btn-primary w-full" disabled={busy}>
            {busy ? 'Creating…' : 'Create room'}
          </button>
          <p className="text-xs text-muted">
            Local demo mode: your room is saved in this browser. You stay the organiser as long as this browser keeps its data.
          </p>
        </form>
      </div>
    </Shell>
  );
}

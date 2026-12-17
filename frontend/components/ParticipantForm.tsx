'use client';

import { useState } from 'react';
import { WISHLIST_CATEGORIES, type Participant, type ParticipantInput, type WishlistCategory } from '@shared/types/domain';
import { Modal } from './Modal';

export const EMOJIS = ['🎅', '🤶', '🧝', '🦌', '⛄', '🎄', '🍪', '🎁', '❄️', '🔔', '🧦', '🕯️', '🦉', '🐧', '🦊', '🐻'];

/** Add or edit one participant. Wishlist editing is shared with the participant self-service page. */
export function ParticipantDialog({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Participant;
  onSubmit: (input: ParticipantInput) => Promise<void>;
}) {
  return (
    <Modal open={open} onClose={onClose} title={initial ? `Edit ${initial.name}` : 'Add participant'}>
      {/* key remounts the form so fields reset per participant */}
      <Form key={initial?.id ?? 'new'} initial={initial} onSubmit={onSubmit} onClose={onClose} />
    </Modal>
  );
}

function Form({ initial, onSubmit, onClose }: { initial?: Participant; onSubmit: (i: ParticipantInput) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [avatar, setAvatar] = useState(initial?.avatar ?? EMOJIS[Math.floor(Math.random() * EMOJIS.length)]!);
  const [tags, setTags] = useState((initial?.tags ?? []).join(', '));
  const [cats, setCats] = useState<WishlistCategory[]>(initial?.wishlist.categories ?? []);
  const [custom, setCustom] = useState((initial?.wishlist.custom ?? []).join(', '));
  const [note, setNote] = useState(initial?.wishlist.note ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await onSubmit({
        name,
        email,
        avatar,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        wishlist: { categories: cats, custom: custom.split(',').map((t) => t.trim()).filter(Boolean), note },
      });
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="lbl" htmlFor="pname">Name</label>
        <input id="pname" className="field" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoFocus />
      </div>
      <fieldset>
        <legend className="lbl">Avatar</legend>
        <div className="flex flex-wrap gap-1.5">
          {EMOJIS.map((em) => (
            <button type="button" key={em} onClick={() => setAvatar(em)} aria-pressed={avatar === em} aria-label={`Avatar ${em}`} className={`chip !px-2 !py-1 text-xl ${avatar === em ? 'on' : ''}`}>
              {em}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="lbl" htmlFor="pemail">Email (optional)</label>
          <input id="pemail" type="email" className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="lbl" htmlFor="ptags">Group tags</label>
          <input id="ptags" className="field" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Family, Roommates" />
        </div>
      </div>
      <WishlistFields cats={cats} setCats={setCats} custom={custom} setCustom={setCustom} note={note} setNote={setNote} />
      {err && (
        <p role="alert" className="text-sm font-semibold text-coral">
          {err}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Add participant'}
        </button>
      </div>
    </form>
  );
}

export function WishlistFields({
  cats,
  setCats,
  custom,
  setCustom,
  note,
  setNote,
}: {
  cats: WishlistCategory[];
  setCats: (c: WishlistCategory[]) => void;
  custom: string;
  setCustom: (s: string) => void;
  note: string;
  setNote: (s: string) => void;
}) {
  return (
    <>
      <fieldset>
        <legend className="lbl">Wishlist categories</legend>
        <div className="flex flex-wrap gap-1.5">
          {WISHLIST_CATEGORIES.map((c) => (
            <button type="button" key={c} className="chip" aria-pressed={cats.includes(c)} onClick={() => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c])}>
              {c}
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="lbl" htmlFor="pcustom">Custom preferences (comma separated)</label>
        <input id="pcustom" className="field" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Green tea, cozy socks" />
      </div>
      <div>
        <label className="lbl" htmlFor="pnote">Note for your Santa</label>
        <textarea id="pnote" className="field" rows={2} maxLength={280} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </>
  );
}

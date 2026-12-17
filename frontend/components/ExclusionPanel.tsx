'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, ArrowLeftRight, Ban, Trash2 } from 'lucide-react';
import type { ExclusionInput } from '@shared/types';
import type { RoomSnapshot } from '@shared/types/domain';
import { RingGraph, type GraphEdge } from './RingGraph';

type Dir = 'ab' | 'ba' | 'both';

export function ExclusionPanel({
  snap,
  locked,
  showAssignments,
  onAdd,
  onRemove,
}: {
  snap: RoomSnapshot;
  locked: boolean;
  showAssignments: boolean;
  onAdd: (rule: ExclusionInput) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [dir, setDir] = useState<Dir>('both');
  const [busy, setBusy] = useState(false);

  const active = snap.participants.filter((p) => p.status === 'active');
  const byId = useMemo(() => new Map(snap.participants.map((p) => [p.id, p])), [snap.participants]);
  const nodes = active.map((p) => ({ id: p.id, label: p.name, avatar: p.avatar }));

  const edges: GraphEdge[] = [
    ...snap.exclusions.map((r): GraphEdge => ({ key: r.id, from: r.a, to: r.b, kind: 'exclude', both: r.bidirectional })),
    ...(showAssignments && snap.assignment
      ? Object.entries(snap.assignment).map(([g, r]): GraphEdge => ({ key: `a-${g}`, from: g, to: r, kind: 'assign' }))
      : []),
  ];

  const toggle = (id: string) => {
    if (locked) return;
    setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 2 ? [s[1]!, id] : [...s, id]));
  };

  const [a, b] = sel.map((id) => byId.get(id)!);

  async function add() {
    if (sel.length !== 2) return;
    setBusy(true);
    try {
      const [x, y] = sel as [string, string];
      await onAdd(dir === 'ba' ? { a: y, b: x, bidirectional: false } : { a: x, b: y, bidirectional: dir === 'both' });
      setSel([]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="excl-h">
      <h2 id="excl-h" className="flex items-center gap-2 text-2xl font-extrabold">
        <Ban className="text-coral" size={22} /> Exclusion visualiser
      </h2>
      <p className="mt-1 text-sm text-muted">
        {locked ? 'Rules are frozen once assignments are locked.' : 'Tap two people, choose a direction, add a NO MATCH rule. Red dashed arrows point from giver to the person they must not draw.'}
      </p>

      {active.length < 2 ? (
        <p className="py-10 text-center text-muted">Add at least two participants to draw connections.</p>
      ) : (
        <RingGraph nodes={nodes} edges={edges} selected={sel} onNodeClick={toggle} label="Participant exclusion graph" />
      )}

      <div className="mb-3 flex flex-wrap gap-3 text-xs text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-0 w-6 border-t-2 border-dashed border-[var(--danger-line)]" /> NO MATCH</span>
        {showAssignments && <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-6 bg-mint" /> assignment</span>}
      </div>

      {!locked && sel.length === 2 && a && b && (
        <div className="card mb-3 space-y-3 p-4" style={{ background: 'var(--bg-2)' }}>
          <p className="font-bold">
            {a.avatar} {a.name} and {b.avatar} {b.name}
          </p>
          <div role="radiogroup" aria-label="Blocked direction" className="grid gap-2 sm:grid-cols-3">
            {(
              [
                ['ab', `${a.name} ↛ ${b.name}`, ArrowRight, `${a.name} can't give to ${b.name}`],
                ['ba', `${b.name} ↛ ${a.name}`, ArrowRight, `${b.name} can't give to ${a.name}`],
                ['both', 'Both ways', ArrowLeftRight, 'Neither can give to the other'],
              ] as const
            ).map(([v, t, Icon, desc]) => (
              <button key={v} type="button" role="radio" aria-checked={dir === v} onClick={() => setDir(v)} className={`chip !justify-start !rounded-xl !p-3 text-left ${dir === v ? 'on' : ''}`}>
                <Icon size={16} className="shrink-0" />
                <span>
                  <span className="block">{t}</span>
                  <span className="block text-[11px] font-normal opacity-80">{desc}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button className="btn btn-coral btn-sm" onClick={add} disabled={busy}>
              <Ban size={15} /> Add NO MATCH rule
            </button>
            <button className="btn btn-sm" onClick={() => setSel([])}>Clear</button>
          </div>
        </div>
      )}

      <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-muted">Rules ({snap.exclusions.length})</h3>
      {snap.exclusions.length === 0 ? (
        <p className="text-sm text-muted">No rules yet. Everyone may draw anyone except themselves.</p>
      ) : (
        <ul className="space-y-1.5">
          {snap.exclusions.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-[color-mix(in_srgb,var(--fg)_14%,transparent)] px-3 py-2 text-sm">
              <span>
                {byId.get(r.a)?.avatar} <b>{byId.get(r.a)?.name}</b> {r.bidirectional ? '⇄' : '→'} {byId.get(r.b)?.avatar} <b>{byId.get(r.b)?.name}</b>
                <span className="ml-2 text-coral">{r.bidirectional ? 'blocked both ways' : `${byId.get(r.a)?.name} can’t give to ${byId.get(r.b)?.name}`}</span>
              </span>
              {!locked && (
                <button className="btn btn-sm" aria-label="Remove rule" onClick={() => onRemove(r.id)}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

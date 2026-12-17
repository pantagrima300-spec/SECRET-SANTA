'use client';

import { useMemo, useState } from 'react';
import { GitBranch, Plus, RotateCcw, Trash2, UserMinus } from 'lucide-react';
import { repairDropout, validateAssignment } from '@shared/algorithms';
import type { Assignment, ExclusionRule, RepairResult } from '@shared/types';
import { RingGraph, type GraphEdge } from './RingGraph';

/** Fixed demonstration dataset: a 6-person cycle. */
const PEOPLE = [
  { id: 'ava', label: 'Ava', avatar: '🎅' },
  { id: 'ben', label: 'Ben', avatar: '🦌' },
  { id: 'cy', label: 'Cy', avatar: '⛄' },
  { id: 'dee', label: 'Dee', avatar: '🎄' },
  { id: 'eli', label: 'Eli', avatar: '🍪' },
  { id: 'fay', label: 'Fay', avatar: '🧝' },
];
const ORIGINAL: Assignment = { ava: 'ben', ben: 'cy', cy: 'dee', dee: 'eli', eli: 'fay', fay: 'ava' };
const name = (id: string) => PEOPLE.find((p) => p.id === id)?.label ?? id;

/**
 * Runs the real repairDropout() on the demo cycle. Nothing here is scripted:
 * change the rules or withdrawals and the engine's actual answer is shown.
 */
export function DropoutLab() {
  const [withdrawn, setWithdrawn] = useState<string[]>([]);
  const [rules, setRules] = useState<ExclusionRule[]>([]);
  const [result, setResult] = useState<RepairResult | null>(null);
  const [ran, setRan] = useState<string[]>([]);
  const [rf, setRf] = useState('ben');
  const [rt, setRt] = useState('dee');

  const toggle = (id: string) => {
    setResult(null);
    setWithdrawn((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]));
  };

  function run() {
    if (withdrawn.length === 0) return;
    setResult(repairDropout(ORIGINAL, withdrawn, rules));
    setRan(withdrawn);
  }
  function reset() {
    setWithdrawn([]);
    setResult(null);
    setRan([]);
  }
  function addRule() {
    if (rf === rt || rules.some((r) => r.from === rf && r.to === rt)) return;
    setRules([...rules, { from: rf, to: rt }]);
    setResult(null);
  }

  const edges = useMemo<GraphEdge[]>(() => {
    if (!result || result.status !== 'repaired') {
      return Object.entries(ORIGINAL).map(([g, r]) => ({ key: `o-${g}`, from: g, to: r, kind: 'assign' as const }));
    }
    const changedGivers = new Set(result.changes.map((c) => c.giver));
    const out: GraphEdge[] = [];
    for (const [g, r] of Object.entries(ORIGINAL)) {
      if (ran.includes(g)) continue;
      if (changedGivers.has(g)) out.push({ key: `rm-${g}`, from: g, to: r, kind: 'removed' });
      else out.push({ key: `k-${g}`, from: g, to: r, kind: 'assign' });
    }
    for (const c of result.changes) out.push({ key: `n-${c.giver}`, from: c.giver, to: c.to, kind: 'changed' });
    return out;
  }, [result, ran]);

  const exclEdges: GraphEdge[] = rules.map((r) => ({ key: `x-${r.from}-${r.to}`, from: r.from, to: r.to, kind: 'exclude' }));
  const remaining = PEOPLE.filter((p) => !ran.includes(p.id)).map((p) => p.id);
  const independentlyValid = result?.status === 'repaired' ? validateAssignment(remaining, rules, result.assignment).valid : null;

  return (
    <section className="card p-5" aria-labelledby="lab-h">
      <h2 id="lab-h" className="flex items-center gap-2 text-2xl font-extrabold">
        <GitBranch className="text-gold" size={22} /> Dropout Lab
      </h2>
      <p className="mt-1 text-sm text-muted">
        Starts from a locked 6-person cycle. Tap people to withdraw them, optionally add NO MATCH rules, then run the repair. The result comes from the real repair engine, not a script.
      </p>

      <RingGraph
        nodes={PEOPLE}
        edges={[...exclEdges, ...edges]}
        selected={withdrawn}
        dimmed={ran}
        onNodeClick={toggle}
        label="Dropout repair demonstration"
      />
      <div className="mb-3 flex flex-wrap gap-3 text-xs text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-6 bg-mint" /> kept</span>
        <span className="flex items-center gap-1"><span className="inline-block h-1 w-6 rounded bg-gold" /> new</span>
        <span className="flex items-center gap-1"><span className="inline-block h-0 w-6 border-t-2 border-dotted border-muted" /> removed</span>
        <span className="flex items-center gap-1"><span className="inline-block h-0 w-6 border-t-2 border-dashed border-[var(--danger-line)]" /> NO MATCH</span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="lbl">Add a NO MATCH rule</h3>
          <div className="flex flex-wrap items-center gap-2">
            <select className="field !w-auto" aria-label="Giver" value={rf} onChange={(e) => setRf(e.target.value)}>
              {PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <span className="text-muted">can’t give to</span>
            <select className="field !w-auto" aria-label="Receiver" value={rt} onChange={(e) => setRt(e.target.value)}>
              {PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <button className="btn btn-sm" onClick={addRule} disabled={rf === rt}>
              <Plus size={14} /> Add
            </button>
          </div>
          {rules.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {rules.map((r) => (
                <li key={`${r.from}${r.to}`} className="chip">
                  {name(r.from)} ↛ {name(r.to)}
                  <button aria-label="Remove rule" onClick={() => { setRules(rules.filter((x) => x !== r)); setResult(null); }}>
                    <Trash2 size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2 md:justify-end">
          <button className="btn btn-primary" onClick={run} disabled={withdrawn.length === 0}>
            <UserMinus size={16} /> Withdraw {withdrawn.length ? withdrawn.map(name).join(', ') : '…'}
          </button>
          <button className="btn" onClick={reset}>
            <RotateCcw size={16} /> Reset
          </button>
        </div>
      </div>

      <div aria-live="polite" className="mt-4">
        {result?.status === 'repaired' && (
          <div className="card p-4" style={{ borderColor: 'var(--mint)' }}>
            <p className="font-bold text-mint">
              Repaired: {result.changedCount} of {remaining.length} assignments changed, {result.preservedCount} preserved ({result.strategy === 'direct-bridge' ? 'direct bridge' : 'local reassignment'}).
            </p>
            <ul className="mt-2 space-y-1 text-sm">
              {result.changes.map((c) => (
                <li key={c.giver}>
                  <b>{name(c.giver)}</b> now gives to <b>{name(c.to)}</b> <span className="text-muted">(was {name(c.from)})</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">Independent validator: {independentlyValid ? 'passed' : 'FAILED'}.</p>
          </div>
        )}
        {result?.status === 'broader_reassignment_required' && (
          <div className="card p-4" style={{ borderColor: 'var(--gold)' }}>
            <p className="font-bold text-gold">Broader reassignment required</p>
            <p className="mt-1 text-sm">{result.message}</p>
          </div>
        )}
        {result?.status === 'impossible' && (
          <div className="card p-4" style={{ borderColor: 'var(--coral)' }}>
            <p className="font-bold text-coral">Repair impossible</p>
            <p className="mt-1 text-sm">{result.message}</p>
          </div>
        )}
      </div>
    </section>
  );
}

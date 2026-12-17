import { describe, expect, it } from 'vitest';
import { EngineInputError, createRng, drawAssignments, repairDropout, validateAssignment } from '../src/algorithms';
import type { Assignment, ExclusionRule } from '../src/types';

const cycle: Assignment = { A: 'B', B: 'C', C: 'D', D: 'A' };

describe('dropout repair', () => {
  it('direct bridge: C withdraws, B -> D, everything else preserved', () => {
    const r = repairDropout(cycle, ['C'], []);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    expect(r.strategy).toBe('direct-bridge');
    expect(r.assignment).toEqual({ A: 'B', B: 'D', D: 'A' });
    expect(r.changes).toEqual([{ giver: 'B', from: 'C', to: 'D' }]);
    expect(r.changedCount).toBe(1);
    expect(r.preservedCount).toBe(2);
    expect(r.affected).toEqual([{ withdrawn: 'C', giverIntoWithdrawn: 'B', receiverFromWithdrawn: 'D' }]);
  });

  it('blocked direct bridge: finds an alternative that changes the fewest edges', () => {
    const rules: ExclusionRule[] = [{ from: 'B', to: 'D' }];
    const r = repairDropout(cycle, ['C'], rules);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    expect(r.strategy).toBe('local-reassignment');
    expect(validateAssignment(['A', 'B', 'D'], rules, r.assignment).valid).toBe(true);
    // 3 people remain, B cannot give to D => unique valid cycle is A->D, D->B, B->A (all three change)
    expect(r.assignment).toEqual({ A: 'D', D: 'B', B: 'A' });
    expect(r.changedCount).toBe(3);
    expect(r.releasedEdges.length).toBe(2);
  });

  it('alternative repair changes exactly one extra edge when that suffices', () => {
    // 6-cycle p0..p5, p3 withdraws. Bridge p2->p4 blocked. Releasing p0->p1 allows p2->p1, p0->p4.
    const orig: Assignment = { p0: 'p1', p1: 'p2', p2: 'p3', p3: 'p4', p4: 'p5', p5: 'p0' };
    const rules: ExclusionRule[] = [{ from: 'p2', to: 'p4' }];
    const r = repairDropout(orig, ['p3'], rules);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    expect(r.changedCount).toBe(2); // k=1 broken + j=1 released
    expect(r.releasedEdges).toHaveLength(1);
    const remaining = ['p0', 'p1', 'p2', 'p4', 'p5'];
    expect(validateAssignment(remaining, rules, r.assignment).valid).toBe(true);
  });

  it('reports "impossible" when the remaining group has no valid draw at all', () => {
    // After C leaves, A and B must swap, but that is prohibited.
    const orig: Assignment = { A: 'B', B: 'C', C: 'A' };
    const rules: ExclusionRule[] = [{ from: 'A', to: 'B' }];
    const r = repairDropout(orig, ['C'], rules);
    expect(r.status).toBe('impossible');
    if (r.status === 'impossible') expect(r.message).toMatch(/cannot be repaired/);
  });

  it('is honest when a valid draw exists but is beyond the allowed repair depth', () => {
    const rules: ExclusionRule[] = [{ from: 'B', to: 'D' }];
    const r = repairDropout(cycle, ['C'], rules, { maxReleasedEdges: 0 });
    expect(r.status).toBe('broader_reassignment_required');
    if (r.status === 'broader_reassignment_required') {
      expect(r.searchedReleaseDepth).toBe(0);
      expect(r.searchTruncated).toBe(false);
      expect(r.message).toMatch(/organiser decision/);
    }
  });

  it('reports truncation when the work cap stops the search', () => {
    const rules: ExclusionRule[] = [{ from: 'B', to: 'D' }];
    const r = repairDropout(cycle, ['C'], rules, { maxCandidates: 1 });
    expect(r.status).toBe('broader_reassignment_required');
    if (r.status === 'broader_reassignment_required') expect(r.searchTruncated).toBe(true);
  });

  it('multiple withdrawals: adjacent chain collapses into one bridge', () => {
    const orig: Assignment = { A: 'B', B: 'C', C: 'D', D: 'E', E: 'A' };
    const r = repairDropout(orig, ['C', 'D'], []);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    expect(r.assignment).toEqual({ A: 'B', B: 'E', E: 'A' });
    expect(r.changedCount).toBe(1);
  });

  it('multiple withdrawals: non-adjacent drops repair independently', () => {
    const orig: Assignment = { a: 'b', b: 'c', c: 'd', d: 'e', e: 'f', f: 'a' };
    const r = repairDropout(orig, ['b', 'e'], []);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    expect(r.changedCount).toBe(2);
    expect(r.preservedCount).toBe(2);
    expect(validateAssignment(['a', 'c', 'd', 'f'], [], r.assignment).valid).toBe(true);
  });

  it('preserves every unaffected match on a large drawn room', () => {
    const p = Array.from({ length: 60 }, (_, i) => `u${i}`);
    const drawn = drawAssignments(p, [], { seed: 5 });
    if (!drawn.ok) throw new Error('draw failed');
    const withdrawn = ['u7', 'u21', 'u40'];
    const r = repairDropout(drawn.assignment, withdrawn, []);
    expect(r.status).toBe('repaired');
    if (r.status !== 'repaired') return;
    const remaining = p.filter((x) => !withdrawn.includes(x));
    expect(validateAssignment(remaining, [], r.assignment).valid).toBe(true);
    const changedGivers = new Set(r.changes.map((c) => c.giver));
    for (const g of remaining) {
      if (!changedGivers.has(g)) expect(r.assignment[g]).toBe(drawn.assignment[g]);
    }
    // with no rules a pure bridge always works: exactly the givers who were assigned a withdrawn person change
    const expected = remaining.filter((g) => withdrawn.includes(drawn.assignment[g] as string)).length;
    expect(r.strategy).toBe('direct-bridge');
    expect(r.changedCount).toBe(expected);
  });

  it('rejects unknown withdrawn participants and empty withdrawals', () => {
    expect(() => repairDropout(cycle, ['Z'], [])).toThrow(EngineInputError);
    expect(() => repairDropout(cycle, [], [])).toThrow(EngineInputError);
  });

  it('does not mutate its inputs', () => {
    const copy = { ...cycle };
    repairDropout(cycle, ['C'], []);
    expect(cycle).toEqual(copy);
  });
});

describe('repair optimality (vs brute force)', () => {
  const perms = <T,>(arr: T[]): T[][] =>
    arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));

  it('matches the true minimum number of changed assignments on random small instances', () => {
    const rng = createRng(2026);
    let repairedCases = 0;
    for (let t = 0; t < 400; t++) {
      const n = 4 + Math.floor(rng() * 3); // 4..6
      const p = Array.from({ length: n }, (_, i) => `p${i}`);
      const rules: ExclusionRule[] = [];
      for (const a of p) for (const b of p) if (a !== b && rng() < 0.25) rules.push({ from: a, to: b });
      const drawn = drawAssignments(p, rules, { seed: t });
      if (!drawn.ok) continue;
      const w = p[Math.floor(rng() * n)] as string;
      const remaining = p.filter((x) => x !== w);
      const blocked = new Set(rules.map((r) => `${r.from}>${r.to}`));

      // brute force: min givers whose receiver differs from the original, over all valid permutations
      let best = Infinity;
      for (const perm of perms(remaining)) {
        let ok = true;
        let diff = 0;
        for (let i = 0; i < remaining.length; i++) {
          const g = remaining[i] as string;
          const r = perm[i] as string;
          if (g === r || blocked.has(`${g}>${r}`)) {
            ok = false;
            break;
          }
          if (drawn.assignment[g] !== r) diff++;
        }
        if (ok) best = Math.min(best, diff);
      }

      const r = repairDropout(drawn.assignment, [w], rules, { maxReleasedEdges: n });
      if (best === Infinity) {
        expect(r.status).toBe('impossible');
      } else {
        expect(r.status).toBe('repaired');
        if (r.status === 'repaired') {
          expect(r.changedCount).toBe(best);
          repairedCases++;
        }
      }
    }
    expect(repairedCases).toBeGreaterThan(100);
  });
});

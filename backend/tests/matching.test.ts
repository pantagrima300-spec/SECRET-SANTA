import { describe, expect, it } from 'vitest';
import {
  ConstraintGraph,
  EngineInputError,
  checkFeasibility,
  createRng,
  drawAssignments,
  expandExclusions,
  validateAssignment,
} from '../src/algorithms';
import type { ExclusionRule } from '../src/types';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

function mustDraw(p: string[], rules: ExclusionRule[], seed: number | string = 1) {
  const r = drawAssignments(p, rules, { seed });
  if (!r.ok) throw new Error(r.error.message);
  return r;
}

describe('constraint-aware draw', () => {
  it('produces a valid permutation for basic groups (many seeds, sizes 2..30)', () => {
    for (let n = 2; n <= 30; n++) {
      for (let seed = 0; seed < 10; seed++) {
        const p = ids(n);
        const { assignment } = mustDraw(p, [], seed);
        expect(validateAssignment(p, [], assignment).valid).toBe(true);
      }
    }
  });

  it('never assigns anyone to themselves', () => {
    const p = ids(12);
    for (let s = 0; s < 50; s++) {
      const { assignment } = mustDraw(p, [], s);
      for (const g of p) expect(assignment[g]).not.toBe(g);
    }
  });

  it('never gives two givers the same recipient', () => {
    const p = ids(25);
    const { assignment } = mustDraw(p, [], 'dup');
    expect(new Set(Object.values(assignment)).size).toBe(p.length);
  });

  it('respects directional exclusions (and still allows the reverse edge)', () => {
    const rules: ExclusionRule[] = [{ from: 'p0', to: 'p1' }];
    let reverseSeen = false;
    for (let s = 0; s < 200; s++) {
      const { assignment } = mustDraw(ids(4), rules, s);
      expect(assignment['p0']).not.toBe('p1');
      if (assignment['p1'] === 'p0') reverseSeen = true;
    }
    expect(reverseSeen).toBe(true);
  });

  it('respects bidirectional exclusions', () => {
    const rules = expandExclusions([{ a: 'p0', b: 'p1', bidirectional: true }]);
    expect(rules).toHaveLength(2);
    for (let s = 0; s < 100; s++) {
      const { assignment } = mustDraw(ids(5), rules, s);
      expect(assignment['p0']).not.toBe('p1');
      expect(assignment['p1']).not.toBe('p0');
    }
  });

  it('is reproducible for the same seed', () => {
    const a = mustDraw(ids(10), [], 'same');
    const b = mustDraw(ids(10), [], 'same');
    expect(a.assignment).toEqual(b.assignment);
  });

  it('handles 2 participants (only valid draw is a swap)', () => {
    expect(mustDraw(['a', 'b'], []).assignment).toEqual({ a: 'b', b: 'a' });
  });

  it('handles a large room with many random exclusions', () => {
    const n = 150;
    const p = ids(n);
    const rng = createRng(42);
    const rules: ExclusionRule[] = [];
    for (let i = 0; i < 600; i++) {
      const a = Math.floor(rng() * n);
      const b = Math.floor(rng() * n);
      if (a !== b) rules.push({ from: `p${a}`, to: `p${b}` });
    }
    const { assignment } = mustDraw(p, rules, 7);
    expect(validateAssignment(p, rules, assignment).valid).toBe(true);
  });

  it('solves a tightly constrained instance (each giver has exactly 2 options)', () => {
    const n = 20;
    const p = ids(n);
    const rules: ExclusionRule[] = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (i !== j && j !== (i + 1) % n && j !== (i + 2) % n) rules.push({ from: `p${i}`, to: `p${j}` });
    const { assignment } = mustDraw(p, rules, 3);
    expect(validateAssignment(p, rules, assignment).valid).toBe(true);
  });

  it('works when the backtracking budget is exhausted (matching fallback is still valid)', () => {
    const p = ids(30);
    const r = drawAssignments(p, [], { seed: 1, maxNodes: 1 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.stats.strategy).toBe('matching-fallback');
      expect(validateAssignment(p, [], r.assignment).valid).toBe(true);
    }
  });
});

describe('impossible constraints', () => {
  it('rejects fewer than 2 participants', () => {
    const r = drawAssignments(['solo'], []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.report.issues[0]?.code).toBe('TOO_FEW_PARTICIPANTS');
  });

  it('reports a giver with nobody left to give to', () => {
    const rules: ExclusionRule[] = [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'c' },
    ];
    const r = drawAssignments(['a', 'b', 'c'], rules);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.report.issues.some((i) => i.code === 'NO_ELIGIBLE_RECIPIENT' && i.participants[0] === 'a')).toBe(true);
      expect(r.error.message).toMatch(/Unable to generate a valid Secret Santa draw/);
    }
  });

  it('reports a receiver nobody may give to', () => {
    const rules: ExclusionRule[] = [
      { from: 'a', to: 'c' },
      { from: 'b', to: 'c' },
    ];
    const r = drawAssignments(['a', 'b', 'c'], rules);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.report.issues.some((i) => i.code === 'NO_ELIGIBLE_GIVER')).toBe(true);
  });

  it('detects subtler Hall violations (no single dead end, still impossible)', () => {
    // a and b can only give to c; c can give to a/b/d; d can give to a/b/c. a,b both need c.
    const p = ['a', 'b', 'c', 'd'];
    const rules: ExclusionRule[] = [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'd' },
      { from: 'b', to: 'a' },
      { from: 'b', to: 'd' },
    ];
    const report = checkFeasibility(new ConstraintGraph(p, rules));
    expect(report.feasible).toBe(false);
    expect(report.issues[0]?.code).toBe('HALL_VIOLATION');
    expect(report.issues[0]?.participants.sort()).toEqual(['a', 'b']);
    expect(drawAssignments(p, rules).ok).toBe(false);
  });

  it('does not silently drop rules: an infeasible set stays infeasible', () => {
    const rules = expandExclusions([{ a: 'a', b: 'b', bidirectional: true }]);
    expect(drawAssignments(['a', 'b'], rules).ok).toBe(false);
  });

  it('feasibility check agrees with brute force on random small instances', () => {
    const rng = createRng(99);
    const perms = (arr: number[]): number[][] =>
      arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
    for (let t = 0; t < 300; t++) {
      const n = 2 + Math.floor(rng() * 5);
      const p = ids(n);
      const rules: ExclusionRule[] = [];
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) if (i !== j && rng() < 0.45) rules.push({ from: p[i]!, to: p[j]! });
      const blocked = new Set(rules.map((r) => `${r.from}>${r.to}`));
      const exists = perms(p.map((_, i) => i)).some((perm) => perm.every((r, g) => r !== g && !blocked.has(`p${g}>p${r}`)));
      expect(checkFeasibility(new ConstraintGraph(p, rules)).feasible).toBe(exists);
      expect(drawAssignments(p, rules, { seed: t }).ok).toBe(exists);
    }
  });

  it('rejects duplicate participant ids', () => {
    expect(() => drawAssignments(['a', 'a'], [])).toThrow(EngineInputError);
  });
});

describe('independent validator', () => {
  const p = ['a', 'b', 'c'];
  it('flags self-match, duplicates, exclusions, missing and unknown entries', () => {
    const v = validateAssignment(p, [{ from: 'a', to: 'b' }], { a: 'a', b: 'c', c: 'c', z: 'a' });
    const codes = v.violations.map((x) => x.code);
    expect(v.valid).toBe(false);
    expect(codes).toContain('SELF_MATCH');
    expect(codes).toContain('DUPLICATE_RECEIVER');
    expect(codes).toContain('MISSING_RECEIVER');
    expect(codes).toContain('UNKNOWN_GIVER');
    expect(validateAssignment(p, [{ from: 'a', to: 'b' }], { a: 'b', b: 'c', c: 'a' }).violations[0]?.code).toBe('EXCLUDED_PAIR');
    expect(validateAssignment(p, [], { a: 'b', b: 'c' }).violations.map((x) => x.code)).toContain('MISSING_GIVER');
  });
});

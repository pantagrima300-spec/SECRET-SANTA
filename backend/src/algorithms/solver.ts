import type { Assignment, DrawResult, ExclusionRule } from '../types';
import { checkFeasibility } from './feasibility';
import { ConstraintGraph } from './graph';
import { maximumMatching } from './matching';
import { createRng, shuffle } from './rng';
import { validateAssignment } from './validator';

export interface DrawOptions {
  /** Makes the draw reproducible. Omit for a fresh random draw. */
  seed?: number | string;
  /** Backtracking work budget before falling back to augmenting-path matching. */
  maxNodes?: number;
}

const DEFAULT_MAX_NODES = 50_000;

/**
 * Constraint-aware draw.
 *  1. Exact feasibility check (explains impossibility, never relaxes a rule).
 *  2. Backtracking search with most-constrained-giver-first (MRV) and forward checking.
 *  3. If the node budget is exhausted (adversarial inputs), fall back to a randomised
 *     maximum matching, which is guaranteed to succeed because step 1 proved feasibility.
 *  4. Independent validation of the final mapping.
 */
export function drawAssignments(
  participants: readonly string[],
  exclusions: readonly ExclusionRule[],
  options: DrawOptions = {},
): DrawResult {
  const graph = new ConstraintGraph(participants, exclusions);
  const report = checkFeasibility(graph);
  if (!report.feasible) {
    return { ok: false, error: { code: 'INFEASIBLE', message: report.summary, report } };
  }

  const rng = createRng(options.seed);
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const ids = graph.ids;

  // Randomised candidate order so the result is not biased by input order.
  const candidates = new Map<string, string[]>(ids.map((g) => [g, shuffle(graph.eligible(g), rng)]));
  const order = shuffle(ids, rng); // tie-break order for MRV

  const assigned = new Map<string, string>();
  const used = new Set<string>();
  let nodes = 0;
  let exhausted = false;

  const search = (): boolean => {
    if (assigned.size === ids.length) return true;
    if (++nodes > maxNodes) {
      exhausted = true;
      return false;
    }

    // Forward checking: every unassigned giver needs an option, and every unused
    // receiver needs at least one unassigned giver able to reach them.
    let pick: string | undefined;
    let pickOptions: string[] = [];
    let best = Infinity;
    const reachable = new Set<string>();
    for (const g of order) {
      if (assigned.has(g)) continue;
      const options = (candidates.get(g) as string[]).filter((r) => !used.has(r));
      if (options.length === 0) return false;
      for (const r of options) reachable.add(r);
      if (options.length < best) {
        best = options.length;
        pick = g;
        pickOptions = options;
      }
    }
    for (const r of ids) if (!used.has(r) && !reachable.has(r)) return false;
    if (pick === undefined) return false;

    for (const r of pickOptions) {
      assigned.set(pick, r);
      used.add(r);
      if (search()) return true;
      assigned.delete(pick);
      used.delete(r);
      if (exhausted) return false;
    }
    return false;
  };

  let strategy: 'backtracking' | 'matching-fallback' = 'backtracking';
  if (!search()) {
    // Only reachable when the budget ran out: feasibility was already proven above.
    strategy = 'matching-fallback';
    const m = maximumMatching(order, (g) => candidates.get(g) as string[]);
    assigned.clear();
    for (const [g, r] of m.matched) assigned.set(g, r);
  }

  const assignment: Assignment = {};
  for (const g of ids) {
    const r = assigned.get(g);
    if (r !== undefined) assignment[g] = r;
  }

  const check = validateAssignment(ids, exclusions, assignment);
  if (!check.valid) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_VALIDATION_FAILED',
        message: `Generated draw failed independent validation: ${check.violations.map((v) => v.message).join(' ')}`,
        report,
      },
    };
  }

  return { ok: true, assignment, stats: { nodesExplored: nodes, strategy } };
}

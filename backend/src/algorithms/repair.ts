import type {
  AffectedEdges,
  Assignment,
  ExclusionRule,
  RepairChange,
  RepairResult,
} from '../types';
import { checkFeasibility } from './feasibility';
import { ConstraintGraph, EngineInputError } from './graph';
import { maximumMatching } from './matching';
import { validateAssignment } from './validator';

export interface RepairOptions {
  /** Max number of otherwise-valid edges that may be released (re-assigned) beyond the broken ones. */
  maxReleasedEdges?: number;
  /** Cap on candidate edge-subsets examined, to bound worst-case work on large rooms. */
  maxCandidates?: number;
}

const DEFAULT_MAX_RELEASED = 3;
const DEFAULT_MAX_CANDIDATES = 50_000;

/**
 * Minimal-change dropout repair.
 *
 * Terminology: withdrawing participants W break edges (g -> w) and (w -> r).
 * "Orphans" are remaining givers whose receiver withdrew; "free receivers" are remaining
 * receivers whose giver withdrew. |orphans| == |free receivers| == k, and every repair
 * must change at least those k givers.
 *
 *  j = 0: re-pair orphans with free receivers only (generalised direct bridge: B->C, C->D => B->D).
 *  j = 1..max: additionally release j currently-valid edges, which adds those givers to the
 *              orphan side and their receivers to the free side, then look for a perfect matching.
 *
 * Smallest j wins, so total changed edges = k + j is provably minimal within the searched depth
 * (if releasing an edge and re-assigning it identically were optimal, a smaller j would have succeeded).
 * Subsets are enumerated exhaustively per depth, so the minimum is exact unless `searchTruncated`.
 */
export function repairDropout(
  original: Assignment,
  withdrawn: readonly string[],
  exclusions: readonly ExclusionRule[],
  options: RepairOptions = {},
): RepairResult {
  const wset = new Set(withdrawn);
  if (wset.size === 0) throw new EngineInputError('At least one withdrawn participant is required.');
  const originalGivers = Object.keys(original);
  for (const w of wset) {
    if (!(w in original)) throw new EngineInputError(`${w} is not part of the current assignment.`);
  }

  const affected: AffectedEdges[] = [...wset].map((w) => ({
    withdrawn: w,
    giverIntoWithdrawn: originalGivers.find((g) => original[g] === w) ?? '',
    receiverFromWithdrawn: original[w] as string,
  }));

  const remaining = originalGivers.filter((g) => !wset.has(g));
  const graph = new ConstraintGraph(remaining, exclusions);

  const report = checkFeasibility(graph);
  if (!report.feasible) {
    return {
      status: 'impossible',
      report,
      affected,
      message:
        'No valid Secret Santa assignment exists for the remaining participants under the current rules, ' +
        'so the exchange cannot be repaired by any method. ' +
        report.summary,
    };
  }

  const orphans = remaining.filter((g) => wset.has(original[g] as string));
  const freeReceivers = remaining.filter((r) => !originalGivers.some((g) => original[g] === r && !wset.has(g)));
  const fixed = remaining.filter((g) => !wset.has(original[g] as string)); // valid edges kept by default

  const maxRelease = Math.min(options.maxReleasedEdges ?? DEFAULT_MAX_RELEASED, fixed.length);
  const maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  let examined = 0;
  let truncated = false;

  const attempt = (released: readonly string[]): Assignment | null => {
    const givers = [...orphans, ...released];
    const receiverPool = new Set([...freeReceivers, ...released.map((g) => original[g] as string)]);
    const m = maximumMatching(givers, (g) => graph.eligible(g).filter((r) => receiverPool.has(r)));
    if (m.unmatched.length > 0) return null;
    const next: Assignment = {};
    for (const g of remaining) next[g] = original[g] as string;
    for (const g of givers) next[g] = m.matched.get(g) as string;
    return next;
  };

  for (let j = 0; j <= maxRelease && !truncated; j++) {
    let found: { assignment: Assignment; released: string[] } | null = null;
    forEachCombination(fixed, j, (subset) => {
      if (++examined > maxCandidates) {
        truncated = true;
        return true;
      }
      const result = attempt(subset);
      if (result) {
        found = { assignment: result, released: [...subset] };
        return true;
      }
      return false;
    });

    if (found) {
      const { assignment, released } = found as { assignment: Assignment; released: string[] };
      const check = validateAssignment(remaining, exclusions, assignment);
      if (!check.valid) {
        // Defensive: never persist something the independent validator rejects.
        throw new Error(`Repair produced an invalid assignment: ${check.violations.map((v) => v.message).join(' ')}`);
      }
      const changes: RepairChange[] = remaining
        .filter((g) => assignment[g] !== original[g])
        .map((g) => ({ giver: g, from: original[g] as string, to: assignment[g] as string }));
      return {
        status: 'repaired',
        strategy: j === 0 ? 'direct-bridge' : 'local-reassignment',
        assignment,
        changes,
        changedCount: changes.length,
        releasedEdges: released.map((g) => ({ giver: g, receiver: original[g] as string })),
        preservedCount: remaining.length - changes.length,
        affected,
      };
    }
  }

  return {
    status: 'broader_reassignment_required',
    affected,
    searchedReleaseDepth: maxRelease,
    searchTruncated: truncated,
    message:
      `No repair was found that changes at most ${orphans.length + maxRelease} assignments` +
      (truncated ? ' (the search was cut short by its work limit)' : '') +
      '. A valid draw for the remaining participants does exist, but it needs a broader reassignment: ' +
      'organiser decision required (increase the repair depth or redraw).',
  };
}

/** Calls fn for each size-k combination in lexicographic order; fn returns true to stop. */
function forEachCombination<T>(items: readonly T[], k: number, fn: (subset: readonly T[]) => boolean): void {
  const subset: T[] = [];
  const walk = (start: number): boolean => {
    if (subset.length === k) return fn(subset);
    for (let i = start; i <= items.length - (k - subset.length); i++) {
      subset.push(items[i] as T);
      const stop = walk(i + 1);
      subset.pop();
      if (stop) return true;
    }
    return false;
  };
  walk(0);
}

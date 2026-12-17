import type { FeasibilityIssue, FeasibilityReport } from '../types';
import type { ConstraintGraph } from './graph';
import { maximumMatching } from './matching';

/**
 * Decides whether ANY valid draw exists and, if not, explains why.
 * A valid draw is exactly a perfect matching in the giver->receiver graph, so
 * this check is exact (not a heuristic): feasible <=> perfect matching exists.
 */
export function checkFeasibility(graph: ConstraintGraph): FeasibilityReport {
  const ids = graph.ids;
  const issues: FeasibilityIssue[] = [];

  if (ids.length < 2) {
    issues.push({
      code: 'TOO_FEW_PARTICIPANTS',
      participants: [...ids],
      message: 'A Secret Santa draw needs at least 2 active participants.',
    });
    return summarise(issues);
  }

  for (const id of ids) {
    if (graph.eligible(id).length === 0) {
      issues.push({
        code: 'NO_ELIGIBLE_RECIPIENT',
        participants: [id],
        message: `${id} has no one left to give to: every other participant is excluded.`,
      });
    }
  }

  const receivable = new Set<string>();
  for (const id of ids) for (const v of graph.eligible(id)) receivable.add(v);
  for (const id of ids) {
    if (!receivable.has(id)) {
      issues.push({
        code: 'NO_ELIGIBLE_GIVER',
        participants: [id],
        message: `${id} cannot receive from anyone: every other participant is prevented from giving to them.`,
      });
    }
  }

  if (issues.length === 0) {
    const m = maximumMatching(ids, (g) => graph.eligible(g));
    if (m.unmatched.length > 0 && m.hall) {
      issues.push({
        code: 'HALL_VIOLATION',
        participants: m.hall.givers,
        message:
          `These ${m.hall.givers.length} participants (${m.hall.givers.join(', ')}) can only give to ` +
          `${m.hall.receivers.length} people (${m.hall.receivers.join(', ')}), so they cannot all give a distinct gift.`,
      });
    }
  }

  return summarise(issues);
}

function summarise(issues: FeasibilityIssue[]): FeasibilityReport {
  if (issues.length === 0) {
    return { feasible: true, issues, summary: 'A valid draw exists under the current rules.' };
  }
  return {
    feasible: false,
    issues,
    summary:
      'Unable to generate a valid Secret Santa draw. ' +
      issues.map((i) => i.message).join(' ') +
      ' Review the restrictions and try again.',
  };
}

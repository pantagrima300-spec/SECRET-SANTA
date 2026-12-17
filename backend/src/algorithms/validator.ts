import type { Assignment, ExclusionRule, ValidationResult, Violation } from '../types';
import { edgeKey } from './graph';

/**
 * Independent final check. Deliberately does NOT use ConstraintGraph or the solver,
 * so a bug in either cannot make an invalid result pass.
 */
export function validateAssignment(
  active: readonly string[],
  exclusions: readonly ExclusionRule[],
  assignment: Assignment,
): ValidationResult {
  const violations: Violation[] = [];
  const activeSet = new Set(active);
  const blocked = new Set(exclusions.map((r) => edgeKey(r.from, r.to)));

  for (const giver of Object.keys(assignment)) {
    if (!activeSet.has(giver)) {
      violations.push({
        code: 'UNKNOWN_GIVER',
        giver,
        message: `${giver} is not an active participant but has an assignment.`,
      });
    }
  }

  const receivedBy = new Map<string, string[]>();
  for (const giver of active) {
    const receiver = assignment[giver];
    if (receiver === undefined) {
      violations.push({
        code: 'MISSING_GIVER',
        giver,
        message: `${giver} has no assigned recipient.`,
      });
      continue;
    }
    if (!activeSet.has(receiver)) {
      violations.push({
        code: 'UNKNOWN_RECEIVER',
        giver,
        receiver,
        message: `${giver} is assigned ${receiver}, who is not an active participant.`,
      });
      continue;
    }
    if (receiver === giver) {
      violations.push({ code: 'SELF_MATCH', giver, receiver, message: `${giver} is assigned themselves.` });
    }
    if (blocked.has(edgeKey(giver, receiver))) {
      violations.push({
        code: 'EXCLUDED_PAIR',
        giver,
        receiver,
        message: `${giver} -> ${receiver} is prohibited by an exclusion rule.`,
      });
    }
    const list = receivedBy.get(receiver) ?? [];
    list.push(giver);
    receivedBy.set(receiver, list);
  }

  for (const receiver of active) {
    const givers = receivedBy.get(receiver) ?? [];
    if (givers.length === 0) {
      violations.push({
        code: 'MISSING_RECEIVER',
        receiver,
        message: `${receiver} is not receiving a gift from anyone.`,
      });
    } else if (givers.length > 1) {
      violations.push({
        code: 'DUPLICATE_RECEIVER',
        receiver,
        message: `${receiver} would receive ${givers.length} gifts (from ${givers.join(', ')}).`,
      });
    }
  }

  return { valid: violations.length === 0, violations };
}

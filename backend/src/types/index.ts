/** Shared engine types. Pure data: no persistence or AWS concerns. */

/** A directional prohibition: `from` must not be assigned to give to `to`. */
export interface ExclusionRule {
  from: string;
  to: string;
}

/** User-facing rule: bidirectional rules expand to two directional ones. */
export interface ExclusionInput {
  a: string;
  b: string;
  bidirectional: boolean;
}

/** giverId -> receiverId */
export type Assignment = Record<string, string>;

export type ViolationCode =
  | 'MISSING_GIVER'
  | 'UNKNOWN_GIVER'
  | 'UNKNOWN_RECEIVER'
  | 'SELF_MATCH'
  | 'EXCLUDED_PAIR'
  | 'DUPLICATE_RECEIVER'
  | 'MISSING_RECEIVER';

export interface Violation {
  code: ViolationCode;
  message: string;
  giver?: string;
  receiver?: string;
}

export interface ValidationResult {
  valid: boolean;
  violations: Violation[];
}

export type FeasibilityIssueCode =
  | 'TOO_FEW_PARTICIPANTS'
  | 'NO_ELIGIBLE_RECIPIENT'
  | 'NO_ELIGIBLE_GIVER'
  | 'HALL_VIOLATION';

export interface FeasibilityIssue {
  code: FeasibilityIssueCode;
  message: string;
  /** Participants involved in the conflict. */
  participants: string[];
}

export interface FeasibilityReport {
  feasible: boolean;
  issues: FeasibilityIssue[];
  summary: string;
}

export type DrawStrategy = 'backtracking' | 'matching-fallback';

export interface DrawStats {
  nodesExplored: number;
  strategy: DrawStrategy;
}

export type DrawErrorCode = 'INFEASIBLE' | 'INTERNAL_VALIDATION_FAILED';

export type DrawResult =
  | { ok: true; assignment: Assignment; stats: DrawStats }
  | {
      ok: false;
      error: { code: DrawErrorCode; message: string; report: FeasibilityReport };
    };

export interface RepairChange {
  giver: string;
  /** Previous receiver (may be a withdrawn participant). */
  from: string;
  to: string;
}

export interface AffectedEdges {
  withdrawn: string;
  /** Who was giving to the withdrawn participant (null if that giver also withdrew). */
  giverIntoWithdrawn: string;
  /** Who the withdrawn participant was giving to. */
  receiverFromWithdrawn: string;
}

export type RepairStrategy = 'direct-bridge' | 'local-reassignment';

export type RepairResult =
  | {
      status: 'repaired';
      strategy: RepairStrategy;
      assignment: Assignment;
      changes: RepairChange[];
      changedCount: number;
      /** Edges that were valid but had to be released to make a repair possible. */
      releasedEdges: Array<{ giver: string; receiver: string }>;
      preservedCount: number;
      affected: AffectedEdges[];
    }
  | {
      status: 'broader_reassignment_required';
      message: string;
      /** Largest number of extra (otherwise valid) edges the search was allowed to release. */
      searchedReleaseDepth: number;
      /** True if the search hit its work cap before exhausting the depth. */
      searchTruncated: boolean;
      affected: AffectedEdges[];
    }
  | {
      status: 'impossible';
      message: string;
      report: FeasibilityReport;
      affected: AffectedEdges[];
    };

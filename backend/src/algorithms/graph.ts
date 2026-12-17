import type { ExclusionInput, ExclusionRule } from '../types';

export class EngineInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineInputError';
  }
}

const SEP = '\u0000';
export const edgeKey = (from: string, to: string): string => `${from}${SEP}${to}`;

/** Expand user-facing rules into directional prohibitions. */
export function expandExclusions(inputs: readonly ExclusionInput[]): ExclusionRule[] {
  const out: ExclusionRule[] = [];
  for (const r of inputs) {
    out.push({ from: r.a, to: r.b });
    if (r.bidirectional) out.push({ from: r.b, to: r.a });
  }
  return out;
}

/**
 * Directed "may give to" graph over active participants.
 * Edge u -> v exists iff u != v and no exclusion rule prohibits u -> v.
 * Rules mentioning non-active participants are irrelevant and ignored; no rule
 * between active participants is ever dropped.
 */
export class ConstraintGraph {
  readonly ids: readonly string[];
  private readonly blocked: Set<string>;
  private readonly adjacency: Map<string, string[]>;

  constructor(participants: readonly string[], exclusions: readonly ExclusionRule[]) {
    const seen = new Set<string>();
    for (const id of participants) {
      if (typeof id !== 'string' || id.length === 0) {
        throw new EngineInputError('Participant ids must be non-empty strings.');
      }
      if (seen.has(id)) throw new EngineInputError(`Duplicate participant id: ${id}`);
      seen.add(id);
    }
    this.ids = [...participants];
    this.blocked = new Set(exclusions.map((r) => edgeKey(r.from, r.to)));
    this.adjacency = new Map();
    for (const u of this.ids) {
      this.adjacency.set(
        u,
        this.ids.filter((v) => v !== u && !this.blocked.has(edgeKey(u, v))),
      );
    }
  }

  has(id: string): boolean {
    return this.adjacency.has(id);
  }

  allows(giver: string, receiver: string): boolean {
    return (
      giver !== receiver &&
      this.adjacency.has(giver) &&
      this.adjacency.has(receiver) &&
      !this.blocked.has(edgeKey(giver, receiver))
    );
  }

  /** Eligible recipients of `giver`, in participant order. */
  eligible(giver: string): readonly string[] {
    return this.adjacency.get(giver) ?? [];
  }
}

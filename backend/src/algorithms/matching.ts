/**
 * Maximum bipartite matching (Kuhn's augmenting paths).
 * Used for (a) feasibility diagnosis with a Hall-violation witness and
 * (b) local repair search, where the sub-problems are tiny.
 */
export interface MatchingResult {
  /** giver -> receiver for every matched giver. */
  matched: Map<string, string>;
  unmatched: string[];
  /**
   * If some giver could not be matched: a set S of givers whose combined eligible
   * receivers N(S) satisfy |N(S)| < |S| (Hall's theorem witness).
   */
  hall?: { givers: string[]; receivers: string[] };
}

export function maximumMatching(
  givers: readonly string[],
  eligible: (giver: string) => readonly string[],
): MatchingResult {
  const receiverOwner = new Map<string, string>();
  const unmatched: string[] = [];
  let hall: MatchingResult['hall'];

  for (const g of givers) {
    const visitedReceivers = new Set<string>();
    const visitedGivers = new Set<string>();
    const augment = (u: string): boolean => {
      visitedGivers.add(u);
      for (const v of eligible(u)) {
        if (visitedReceivers.has(v)) continue;
        visitedReceivers.add(v);
        const owner = receiverOwner.get(v);
        if (owner === undefined || augment(owner)) {
          receiverOwner.set(v, u);
          return true;
        }
      }
      return false;
    };
    if (!augment(g)) {
      unmatched.push(g);
      hall ??= { givers: [...visitedGivers], receivers: [...visitedReceivers] };
    }
  }

  const matched = new Map<string, string>();
  for (const [receiver, giver] of receiverOwner) matched.set(giver, receiver);
  return hall ? { matched, unmatched, hall } : { matched, unmatched };
}

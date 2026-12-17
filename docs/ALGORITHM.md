# Algorithm notes (implemented and tested)

Code: `backend/src/algorithms/`. Tests: `backend/tests/`. No persistence or AWS dependencies.

## Draw
A valid draw is a perfect matching in the directed graph where giver u may give to v iff `u != v` and no rule prohibits `u -> v`.

1. **Feasibility (exact).** Maximum bipartite matching (Kuhn). If it is not perfect, a Hall's-theorem witness is reported: a set of givers who together can reach fewer receivers than their number. Dead-end givers and unreachable receivers are reported separately. Rules are never dropped.
2. **Backtracking search.** Most-constrained-giver-first, randomised candidate order, forward checking (prune if any giver has no option or any receiver is unreachable).
3. **Work budget.** If the node budget (default 50,000) runs out, a randomised maximum matching is used instead. It is guaranteed to succeed because step 1 proved feasibility. The result reports which strategy ran.
4. **Independent validation.** `validateAssignment` shares no code with the solver and must pass before a result is returned.

A draw is a permutation, so two-person swaps (A to B, B to A) are allowed; it is not forced to be a single cycle.

## Dropout repair
Withdrawn set W. *Orphans* are remaining givers whose receiver left; *free receivers* are remaining receivers whose giver left. Both have size k.

- j = 0: re-pair orphans with free receivers only (the direct bridge, generalised to several withdrawals).
- j = 1, 2, ...: also release j currently valid edges, then look for a perfect matching on the enlarged sets. Subsets are enumerated exhaustively per depth.

The smallest j that works gives k + j changed assignments. A brute-force test over random 4 to 6 person instances confirms this is the true minimum.

Outcomes:
- `repaired`: lists exactly which assignments changed.
- `broader_reassignment_required`: a valid draw exists but needs more than the allowed depth (default 3 released edges, 50,000 candidate subsets). `searchTruncated` says whether the cap cut the search short.
- `impossible`: no valid draw exists for the remaining participants.

## Known limits
- Repair depth and candidate cap are bounded, so very large rooms with heavy constraints may report `broader_reassignment_required` where a deeper search would succeed.
- Rules added after a draw are not re-checked against kept edges by `repairDropout`; the backend should run `validateAssignment` on the locked assignment first.

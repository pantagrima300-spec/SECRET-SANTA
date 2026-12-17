# Architecture

## Problem
Secret Santa is a perfect matching in a directed graph (giver -> receiver) with forbidden edges (self, couples, past years, custom exclusions). Naive shuffle-and-retry fails or loops on tight constraints, and a dropout after the draw normally forces everyone to redraw. This project (1) decides feasibility exactly, (2) draws a valid assignment, (3) repairs a dropout with the fewest changes, and (4) keeps assignments private.

## Layout
```
backend/   shared engine + business rules + API + Lambda handlers (TypeScript)
frontend/  Next.js UI; imports backend code via the @shared alias
infrastructure/template.yaml   SAM: REST API, 16 Lambdas, DynamoDB
docs/
```

## Layers (dependencies point down)
```
UI (Next.js pages/components)
  lib/service.ts  --selects-->  LocalSantaService | HttpSantaService      (SantaService interface)
                                      |                    |
                              SantaCore + LocalRepository  HTTP -> API Gateway -> Lambda -> dispatch
                                                                    |
                                                          SantaCore + DynamoRepository
SantaCore  ->  algorithms/ (feasibility, solver, validator, repair)
```
- **`algorithms/`**: pure functions, seeded RNG, no I/O. Kuhn matching for exact feasibility (with a Hall-violation witness), backtracking solver with MRV and a node budget, independent validator, bounded-search dropout repair. See `ALGORITHM.md`.
- **`SantaCore`**: every business rule, written once against a `RoomRepository` port (`load`, `commit`, `findToken`). The browser demo and the Lambdas run the same code.
- **Repositories**: `LocalRepository` (key-value blob in localStorage) and `DynamoRepository` (single table, one `TransactWriteItems` per write).
- **API layer** (`api/`): route table, auth, validation, rate limiting, error masking. Each Lambda file just calls `lambdaFor('<route>')`.

## Key decisions and trade-offs
| Decision | Why | Cost / alternative |
|---|---|---|
| Optimistic concurrency on `room.version` | Two tabs or organisers cannot silently overwrite each other; conflicts surface as 409. | Clients must refetch on conflict. Locks were the alternative; worse on serverless. |
| Whole room written in one transaction (max 100 items) | All-or-nothing draw/lock; no half-locked rooms. | Caps rooms at 50 participants. |
| Organiser key + per-person reveal tokens, only SHA-256 hashes stored | No accounts needed; a database leak does not reveal usable links. Tokens are 256-bit random. | Lost organiser key means lost control (no recovery). Reveal links can be reissued by the organiser. |
| Same 401 for unknown room and wrong key | Prevents room-id probing. | Slightly harder debugging. |
| Provisioned DynamoDB 20/20 | Within the Free Tier allowance found on 2026-12-17; on-demand did not appear covered. | Large locks may throttle (unmeasured). |
| No API Gateway access logs | Tokens are in URL paths and would be logged. | Less observability; Lambda logs contain only route and error class. |
| Rate limiter fails open | A counter outage should not take the app down. | Abuse protection degrades; stage throttling is the backstop. |
| Dedicated mode label in UI | LOCAL DEMO, LOCAL API (EMULATED) and LIVE AWS are never confused. | None. |

## Failure modes worth knowing
- Infeasible constraints: the draw returns 422 with the blocking participants (Hall witness), not a retry loop.
- Solver budget exhausted: falls back to randomized matching, then validates independently; a result is only returned if the validator passes.
- Repair cannot find a bounded fix: status `broader_reassignment_required`; the organiser must explicitly accept a full redraw.
- Emulator vs AWS: the emulator reproduces the conditions and transaction limits the code uses, but real DynamoDB behaviour is unverified.

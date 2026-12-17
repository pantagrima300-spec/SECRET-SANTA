# API (implemented, tested against emulators only)

Code: `backend/src/api/` (HTTP layer), `backend/src/handlers/` (one Lambda entry file per route), `backend/src/services/core.ts` (business rules), `backend/src/database/dynamoRepository.ts` (DynamoDB).

**Not yet verified against real AWS.** The DynamoDB repository is tested against an in-memory emulator written for this project (`backend/tests/helpers/fakeDynamo.ts`). It models the operations we use (paged Query, Get, TransactWrite with the two condition expressions, 100-item cap, duplicate-key rejection). Real DynamoDB behaviour must still be checked after the first deployment.

## Auth
- Public: `POST /rooms`, `GET /reveal/{token}`, `PUT /reveal/{token}/wishlist`.
- Everything else needs `Authorization: Bearer <organiserKey>`. The key is returned once by `POST /rooms`; only its SHA-256 hash is stored. Unknown room and wrong key return the same 401.
- Reveal tokens are 256-bit random, stored only as SHA-256 hashes, and revoked when a participant withdraws or a link is reissued.

## Endpoints
| Method | Path | Purpose |
|---|---|---|
| POST | `/rooms` | Create room. 201 `{roomId, organiserKey}`. 10 per hour per IP. |
| GET | `/rooms/{id}` | Organiser snapshot |
| PATCH | `/rooms/{id}` | Edit title, description, date, budget |
| POST | `/rooms/{id}/participants` | Add participant (max 50, before lock) |
| PATCH | `/rooms/{id}/participants/{uid}` | Edit participant |
| DELETE | `/rooms/{id}/participants/{uid}` | Remove before lock. After lock use dropout (409) |
| POST | `/rooms/{id}/participants/{uid}/reveal-token` | Reissue link, old link stops working |
| POST | `/rooms/{id}/exclusions` | `{a, b, bidirectional}`, a must not give to b. 201 |
| DELETE | `/rooms/{id}/exclusions/{rid}` | Remove rule (before lock) |
| GET | `/rooms/{id}/validate` | Exact feasibility report |
| POST | `/rooms/{id}/draw` | `{expectedVersion}`; 422 with explanation if impossible |
| POST | `/rooms/{id}/lock` | `{expectedVersion}`; returns snapshot and the raw reveal links once |
| POST | `/rooms/{id}/dropout` | `{participantIds, expectedVersion, allowFullRedraw?}`, max 10 ids |
| POST | `/rooms/{id}/complete` | Mark completed |
| GET | `/reveal/{token}` | Own recipient only. 30 per minute per IP |
| PUT | `/reveal/{token}/wishlist` | Participant edits own wishlist. 30 per minute per IP |

The first nine routes in the original brief are all present; the rest were needed by the UI contract (`SantaService`).

## Errors
`{ "error": { "code", "message", "details"? } }`
`VALIDATION` 400, `UNAUTHORIZED` 401, `NOT_FOUND` 404, `CONFLICT` 409 (stale `expectedVersion` or lost race), `BAD_STATE` 409, `INFEASIBLE` 422 (details = feasibility report), `RATE_LIMITED` 429 (+`Retry-After`), `INTERNAL` 500 (generic message, no details).

## Concurrency and atomicity
Every write is one DynamoDB `TransactWriteItems` guarded by `version` on the room META item. `draw`, `lock` and `dropout` require the caller's `expectedVersion`. Other organiser writes retry up to 5 times on a lost race. A failed or conflicting commit changes nothing. Participant wishlist edits assert the current version but do not bump it, so they never invalidate the organiser's view. If an organiser edit and a wishlist edit hit the same participant at once, the last write wins.

## Data model (single table)
| PK | SK | Content |
|---|---|---|
| `ROOM#<id>` | `META` | room, organiser key hash, token hashes, `version` |
| `ROOM#<id>` | `USER#<uid>` | participant |
| `ROOM#<id>` | `RULE#<from>#<to>` | exclusion rule |
| `ROOM#<id>` | `MATCH#<giver>` | assignment |
| `ROOM#<id>` | `AUDIT#<time>#<seq>#<id>` | audit event (no giver/receiver pairs) |
| `TOKEN#<sha256>` | `REVEAL` | token to room and participant |
| `RL#<scope>#<hashed ip>` | `W#<window>` | rate-limit counter (TTL attribute `ttl`) |

Limits (50 participants, 10 withdrawals per call) keep every write inside the 100-item transaction cap; a test checks the largest case.

## Security notes and known gaps
- Logs contain only route name and error class, never bodies, tokens, keys or assignments (tested). **Do not enable API Gateway access logging that records the full path**, because reveal tokens are in the URL.
- Rate limiter fails open if DynamoDB errors; API Gateway stage throttling (set in `infrastructure/template.yaml`, 20 req/s, burst 40) is the backstop.
- Organiser auth is a bearer secret, not an account system. Losing the key means losing organiser access. Cognito would improve this but is outside the Free Tier-only scope.
- Organiser snapshots include the full assignment map by design (the organiser ran the draw). The UI hides it until asked.
- CORS origin comes from `ALLOWED_ORIGIN`; preflight handling is configured in the template; the local dev server answers preflight itself.

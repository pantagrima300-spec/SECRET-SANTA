# Testing

Run: `cd backend && npm test` (102 tests, ~seconds) and `npx tsc --noEmit` in `backend/` and `frontend/`.

## What is automated
| Suite | Covers |
|---|---|
| `matching`, `repair` | Engine: feasibility, constraint validity, determinism by seed, dropout repair incl. brute-force optimality over random instances. |
| `service` | Business rules, run against three backends: local repository, DynamoDB repository on an emulator, and the **HTTP client -> API handlers -> DynamoDB repository (emulator)**. Identical assertions on all three. |
| `api` | Routing, auth, validation, status codes, rate limiting, headers, error masking, privacy of responses, Lambda adapter. |
| `dynamo` | Concurrency/conflicts, all-or-nothing transactions, pagination, 50-person room, token revocation, rate limiter. |
| `devserver` | Local API server over a real TCP socket: CORS preflight, full flow through `HttpSantaService`, 404s. |
| `template` | `template.yaml` stays in sync with routes; IAM is table-scoped with no wildcards or Scan; provisioned capacity within Free Tier; no access logging. |

## Manual browser check (2026-12-17, production build against the local API)
- Badge showed LOCAL API (EMULATED). Demo room created, drawn and locked; browser storage held only the organiser key, link vault and recent list, not the room.
- After clearing all storage, a reveal link still opened ("Open your gift" screen for the right person), proving the data is server-side. A bogus token showed "Link not valid".
- No horizontal document overflow at 375, 768 and desktop widths on `/`, `/new`, `/lab`, `/room/[id]`. The participant table scrolls inside its own container on phones. Only console error: the expected 404 for the bogus token.
- Reveal API response contains only room info, `me` and `recipient`. CORS allows only the configured origin.

## Not covered (be honest about it)
- **Real AWS**: DynamoDB behaviour is verified only against my emulator (conditions, transactions, throttling, TTL are not). API Gateway/Lambda/IAM never ran. `sam validate/build/deploy` were never run (SAM CLI absent).
- No automated UI tests (no Playwright/Cypress); browser checks above are manual. Edit dialogs, bulk add, reissue-link and full-redraw buttons were not exercised.
- No load test; provisioned-capacity throttling on large locks is unmeasured.
- Rate limiter fails open if the counter write fails.
- Accessibility was not audited with a tool (no axe/Lighthouse run).

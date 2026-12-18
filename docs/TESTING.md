# Testing

Run: `cd backend && npm test` (102 tests, ~seconds; 113 with DynamoDB Local, see below) and `npx tsc --noEmit` in `backend/` and `frontend/`.

## What is automated
| Suite | Covers |
|---|---|
| `matching`, `repair` | Engine: feasibility, constraint validity, determinism by seed, dropout repair incl. brute-force optimality over random instances. |
| `service` | Business rules, run against three backends: local repository, DynamoDB repository on an emulator, and the **HTTP client -> API handlers -> DynamoDB repository (emulator)**. Identical assertions on all three. |
| `api` | Routing, auth, validation, status codes, rate limiting, headers, error masking, privacy of responses, Lambda adapter. |
| `dynamo` | Concurrency/conflicts, all-or-nothing transactions, pagination, 50-person room, token revocation, rate limiter. |
| `devserver` | Local API server over a real TCP socket: CORS preflight, full flow through `HttpSantaService`, 404s. |
| `template` | `template.yaml` stays in sync with routes; IAM is table-scoped with no wildcards or Scan; provisioned capacity within Free Tier; no access logging. |

## Browser end-to-end tests (Playwright)
`cd frontend; npm run test:e2e` builds the UI, starts the local dev API (in-memory emulator, ports 4300/3300) and drives the installed Microsoft Edge (no browser download). 12 tests pass (2026-12-18; 7 functional + 3 rules/redraw + 2 axe): LOCAL API badge, create room + bulk add + edit + remove, draw -> lock -> reveal in a brand-new browser context, invalid token, reissue (old link revoked, new one works), withdraw after lock, and no horizontal overflow at 375px on `/`, `/new`, `/lab` and the room page.
It found one real bug that my earlier manual check missed: the header overflowed by 24px at 375px (my earlier check ran in a 398px-wide emulated window). Fixed in `components/Chrome.tsx`.
Rules and redraw (`e2e/rules-redraw.spec.ts`): adding a both-ways and a one-way NO MATCH rule through the graph and removing one; the draw honouring rules; an impossible rule set showing the explanation with nothing drawn; rules freezing after lock; and the **full-redraw** path. For the last one, the room is built through the real API as a ring where each person may only give to the next or the one after (exactly two valid draws). The test redraws until it gets the "everyone +2" draw, locks, withdraws one person in the UI, checks that "No minimal repair found" appears and the server still has the old assignment, then accepts the full redraw and checks every remaining assignment follows the ring rules. I first searched random rooms of 7 to 10 people for a case that needs a full redraw and found none, so this ring construction is the only trigger I have; real rooms will rarely hit it.
Caveat: the dev API allows 10 room creations per hour per IP, and the suite now creates exactly 10 rooms. Adding another room-creating test will hit the limit (HTTP 429); raise the dev server's limit first.
Test-side notes: the floating gift is never "stable", so that click uses `force`; modals have exit animations, so tests wait for the dialog to disappear.

## Lighthouse (2026-12-18, Edge headless, production build, local demo mode)
Accessibility and Best Practices, mobile emulation: `/`, `/new`, `/lab` and an invalid reveal link all scored **100 / 100** after one fix (a missing favicon logged a 404 console error, which cost 4 Best Practices points; added `app/icon.svg`). Desktop preset on `/`, `/new`, `/lab`: accessibility 100.
Lighthouse is automated and catches roughly a third of accessibility problems, so 100 does not mean accessible. **axe-core in Playwright** (`e2e/a11y.spec.ts`, WCAG 2.0/2.1 A+AA rules) covers what Lighthouse could not reach, in both themes: the room page (draft and locked), the bulk-add modal, and the reveal page closed and opened. It found real colour-contrast failures in the light theme (bright mint, coral and gold used as text, and 50%-opacity inactive status chips, 2.2 to 3.5:1). Fixed with darker text "ink" colours in the light theme (`--mint-ink`, `--coral-ink`, `--gold-ink` in `globals.css`) and 70% opacity for inactive chips; all pass now.
**Still not audited:** keyboard-only use, focus order and focus traps in modals, screen-reader behaviour, the edit modal and withdraw dialog, toasts, and the Dropout Lab results. axe cannot check these. Reports are in `tools/lh/` (git-ignored).

## DynamoDB Local (optional, real DynamoDB engine, not AWS)
DynamoDB Local is Amazon's free local DynamoDB. It is not open source, and it is not AWS: no account, no cost, no IAM, no API Gateway or Lambda. It supports transactions and conditional writes, so it checks my repository against a real engine instead of only my emulator. It is downloaded to `tools/dynamodb-local` (git-ignored) from the link in AWS's docs; it needs Java 17+.
```powershell
cd backend; npm run dev:ddb                                   # terminal 1: persistent DB in ../tools/ddb-data, port 8000
cd backend; $env:DYNAMODB_ENDPOINT='http://localhost:8000'; npm test    # terminal 2: +11 service tests on DynamoDB Local
cd backend; $env:DYNAMODB_ENDPOINT='http://localhost:8000'; $env:PORT='4000'; npm run dev:api   # API that keeps data across restarts
```
Result on 2026-12-18 (DynamoDB Local 3.3.2): all 113 tests pass; a room survived an API restart. Still unverified: IAM, throttling and provisioned capacity (it ignores capacity), TTL timing, API Gateway/Lambda.

## Manual browser check (2026-12-17, production build against the local API)
- Badge showed LOCAL API (then labelled "LOCAL API (EMULATED)"). Demo room created, drawn and locked; browser storage held only the organiser key, link vault and recent list, not the room.
- After clearing all storage, a reveal link still opened ("Open your gift" screen for the right person), proving the data is server-side. A bogus token showed "Link not valid".
- No horizontal document overflow at 375, 768 and desktop widths on `/`, `/new`, `/lab`, `/room/[id]`. The participant table scrolls inside its own container on phones. Only console error: the expected 404 for the bogus token.
- Reveal API response contains only room info, `me` and `recipient`. CORS allows only the configured origin.

## Not covered (be honest about it)
- **Real AWS**: DynamoDB behaviour is verified against my emulator and DynamoDB Local (conditions and transactions yes; throttling and TTL no). API Gateway/Lambda/IAM never ran. `sam validate/build/deploy` were never run (SAM CLI absent).
- UI tests cover the main flows only (see above). Not covered: participant wishlist editing from the reveal page, dark/light theme visuals, and Edge is the only browser tested.
- No load test; provisioned-capacity throttling on large locks is unmeasured.
- Rate limiter fails open if the counter write fails.
- Accessibility: only the Lighthouse scope above; no manual keyboard or screen-reader testing.

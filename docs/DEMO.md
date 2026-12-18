# Demo script (about 4 minutes)

**Be upfront at the start:** "This runs against a local API on a local DynamoDB engine. It is not deployed to AWS; the AWS template is written and tested but never deployed." The footer badge says LOCAL API so the claim is visible.

## Setup (before the audience arrives)
Three PowerShell windows (see README for details):
```powershell
cd backend; npm run dev:ddb
```
```powershell
cd backend; $env:DYNAMODB_ENDPOINT='http://localhost:8000'; $env:PORT='4000'; npm run dev:api
```
```powershell
cd frontend; $env:NEXT_PUBLIC_API_URL='http://localhost:4000'; $env:NEXT_PUBLIC_API_KIND='emulator'; npm run build; npm start
```
Open `http://localhost:3000`. Have a second browser profile or a phone on the same network ready for the reveal (the API's CORS origin must match the page origin, so for a phone use the default localhost only on the laptop; a phone needs the laptop's IP set in `ALLOWED_ORIGIN` and `NEXT_PUBLIC_API_URL`). If unsure, use a private window on the laptop: it has separate storage.

## Script
| Time | Do | Say |
|---|---|---|
| 0:00 | Landing page. Point at the badge. | "Secret Santa fails in two places: tight constraints (couples, past years) and dropouts. Shuffle-and-retry loops or forces a full redraw." |
| 0:30 | Click **Try a demo room**. | "Six people, three rules: Aarav and Meera can't draw each other, and so on." |
| 0:45 | Show the exclusion graph; **Validate constraints**. | "Before drawing, the engine decides exactly whether any valid draw exists, using bipartite matching. If not, it names who is blocking." |
| 1:15 | **Run constraint draw**, then **Lock assignments**. | "Every result is re-checked by a separate validator. Locking issues one private link per person; only hashes are stored." |
| 1:45 | **Copy reveal links**, open one in a private window. **Open your gift.** | "This page can only see its own recipient. The data lives on the server, not in this browser." |
| 2:15 | Open an invalid or old link. | "Same safe error for wrong and revoked tokens." |
| 2:30 | Back in the room: **Withdraw** someone, **Withdraw & repair**. | "Someone dropped out. Instead of redrawing everyone, it changes the fewest assignments it can, and keeps everyone else's gift. The leaver's link is revoked." |
| 3:15 | Open **Dropout Lab** (`/lab`). | "Here I can block the bridge and watch it fall back to a small local reassignment. A brute-force test checks the repair is minimal on random cases." |
| 3:40 | Close. | "102 backend tests, 7 browser tests, a SAM template ready to deploy. Honest gaps: never run on real AWS, only Edge tested." |

## Likely questions
- **Why not just shuffle until valid?** It can loop forever on infeasible input and cannot explain why. Exact feasibility gives a reason.
- **Is the repair optimal?** Within a bounded search (default up to 3 released edges); beyond that it says "broader reassignment required" instead of guessing. Verified against brute force on random small instances only.
- **What stops the organiser peeking?** Not much: the organiser's key can read all assignments in this design. Reveal links protect participants from each other, not from the organiser. Say so if asked.
- **Is it on AWS?** No. The template targets Free Tier services, but it has never been deployed.
- **How is success measured?** Tests pass, every draw passes the independent validator, repairs change the minimum number of assignments on tested cases. There is no user study.

## If something breaks live
Restart the API and rebuild the demo room with **Try a demo room**; with DynamoDB Local the data persists, with the in-memory emulator it does not. Keep the test run (`npm run test:e2e`) output as a backup screenshot.

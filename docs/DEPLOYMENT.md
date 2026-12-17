# Deployment guide

**Nothing has been deployed.** The template has been linted and cross-checked against the code, but `sam build`, `sam validate` and `sam deploy` have not been run (the SAM CLI and AWS CLI are not installed on the development machine and no AWS credentials were used). Treat the first deployment as the real test.

## What gets created
`infrastructure/template.yaml` (AWS SAM):

| Resource | Notes |
|---|---|
| 1 DynamoDB table | Single table, **provisioned** 20 RCU / 20 WCU (parameters), TTL on `ttl`, PITR off, `DeletionPolicy: Delete` |
| 1 API Gateway REST API | Regional, stage throttling 20 req/s (burst 40), CORS locked to `AllowedOrigin`, **no access logs** |
| 16 Lambda functions | Node.js 22, arm64, 256 MB, 10 s, one per route, bundled with esbuild |
| 1 CloudWatch log group | Shared, JSON logs, 7-day retention |
| 1 AWS Budget (optional) | Only if `BudgetEmail` is set. Cost alert, no actions |

Plus the IAM roles SAM generates, one per function.

## Free Tier check (done 2026-12-17, from AWS pages; re-check before deploying)
Free Tier terms changed in July 2025 and some AWS pages disagree with each other, so confirm in your own Billing console.

- **Account plan.** Accounts created on or after 15 July 2025 start on a *Free plan*: up to $200 in credits (about $100 at sign-up plus up to $100 for trying services), lasting up to **6 months or until credits run out**. When the plan ends the account closes, with content kept for 90 days while you can upgrade. Always Free services stay free within limits on both plans. Older accounts are on the legacy program. The FAQ gives both 6 and 12 months for credit expiry in different places, so check the Billing console for your dates. ([Free Tier FAQs](https://aws.amazon.com/free/free-tier-faqs/), [plans](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html))
- **Lambda.** 1M requests and 400,000 GB-seconds per month; the same allowance applies to arm64 and x86. ([pricing](https://aws.amazon.com/lambda/pricing/))
- **DynamoDB.** 25 GB storage plus **25 provisioned RCU and 25 provisioned WCU**. The allowance is for provisioned capacity, which is why the table is provisioned. Sources do not explicitly say on-demand is excluded, so I treat it as not covered. The pricing page and the Free Tier pages label this allowance differently ("Try DynamoDB" vs "always free"), so check it. ([pricing](https://aws.amazon.com/dynamodb/pricing/))
- **API Gateway.** 1M REST API calls per month for 12 months, new customers only. After that, calls are billed (list price in the sources was about $3.50 per million; check the current page). It is not an Always Free service. ([pricing](https://aws.amazon.com/api-gateway/pricing/))
- **CloudWatch Logs.** 5 GB of log data per month (ingestion, storage and queries share the pool). ([pricing](https://aws.amazon.com/cloudwatch/pricing/))
- **AWS Budgets.** Budgets without actions are free; the first two action-enabled budgets are free. The template's budget has no actions. ([pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/))
- **Amplify Hosting.** The sources show two pricing models: a newer plan-based one (Basic plan at $0 with monthly compute and data-transfer allowances, where builds and server-side rendering share one pool) and an older pay-as-you-go one (1,000 free build minutes, 15 GB served, 500,000 SSR requests). They conflict, so check the Amplify console before relying on either. ([Amplify pricing](https://aws.amazon.com/amplify/pricing/))

**Deliberately not used** because they are paid or outside the Free Tier-only scope: Cognito, Secrets Manager, WAF, X-Ray, DynamoDB on-demand, PITR, custom domains/Route 53, customer-managed KMS keys.

### Expected cost at demo scale
A room of 20 people is a few hundred API calls, so a hackathon demo is tiny next to Lambda's 1M and API Gateway's 1M monthly calls. I have not measured real traffic, so this is an estimate, not a guarantee. The realistic ways to be charged are: API Gateway after its 12-month allowance, an abusive traffic spike (stage throttling and rate limits cap this), or forgetting to delete the stack after the Free plan ends.

### DynamoDB throttling caveat
Provisioned capacity is a per-second budget and transactional writes cost 2 WCU per item. Locking a 50-person room writes about 52 items, roughly 100+ WCU in one transaction. DynamoDB's burst capacity (unused capacity is banked for up to 5 minutes) normally absorbs this on a quiet table, but repeated large operations in a few seconds could throttle and surface as a 500. This is unmeasured. If it happens, raise capacity to the 25 maximum, or accept the cost of on-demand.

## Prerequisites
- An AWS account you control, and an **IAM role or user for deployment, not the root user**. `sam deploy` creates IAM roles, so the deployer needs IAM, CloudFormation, Lambda, API Gateway, DynamoDB, CloudWatch Logs and S3 permissions. I did not write a custom deployer policy because I cannot verify one without deploying; on a throwaway account, an administrator role is the simplest option.
- [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), Node 22+.
- **Billing alert first.** In the Billing console, enable alerts, then deploy with `BudgetEmail` set (or create a budget by hand).
- Pick a region. The linter's region data lists `AWS::Budgets::Budget` as unavailable in a number of regions (for example af-south-1, eu-north-1, ap-south-2); `us-east-1` and `ap-south-1` were not on that list. If your region is, leave `BudgetEmail` empty and create the budget in the console.

## Deploy (you run these; I will not)
```powershell
cd backend
npm install
cd ..\infrastructure
sam validate --lint
sam build
sam deploy --guided
```
Guided prompts: stack name (e.g. `secretsanta-sorted`), your region, `AllowedOrigin` (use `http://localhost:3000` for local testing against AWS, later your hosted frontend origin), optional `BudgetEmail`. Answer **yes** to saving arguments, then copy `configuration/samconfig.toml.example` for reference. Review the change set before confirming.

The stack output `ApiUrl` is the base URL.

## Smoke test (PowerShell)
```powershell
$api = "<ApiUrl from the stack outputs>"
$room = Invoke-RestMethod -Method Post "$api/rooms" -ContentType 'application/json' -Body '{"title":"Smoke","exchangeDate":"2026-12-24","budgetCap":10}'
$h = @{ Authorization = "Bearer $($room.organiserKey)" }
Invoke-RestMethod "$api/rooms/$($room.roomId)" -Headers $h
try { Invoke-RestMethod "$api/reveal/not-a-real-token-aaaaaaaaaaaaaaaaaaaa" } catch { $_.Exception.Response.StatusCode.value__ }
```
Expected: the room snapshot, then `404` (works in Windows PowerShell 5.1 and PowerShell 7). Do not paste organiser keys or reveal links into chats or tickets.

## Least-privilege permission matrix (Lambda to DynamoDB, table ARN only)
`TransactWriteItems` has no IAM action of its own; each item in a transaction is authorised by the underlying action. ([AWS docs](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html))

| Function group | Actions |
|---|---|
| `getRoom`, `validate` | `Query` |
| Organiser writes (`updateRoom`, `addParticipant`, `updateParticipant`, `removeParticipant`, `addExclusion`, `removeExclusion`, `draw`, `lock`, `dropout`, `revealToken`, `complete`) | `Query`, `PutItem`, `DeleteItem` |
| `createRoom` | `PutItem`, `UpdateItem` (rate limiter) |
| `getReveal` | `Query`, `GetItem`, `UpdateItem` (rate limiter) |
| `updateWishlist` | `Query`, `GetItem`, `UpdateItem`, `PutItem`, `ConditionCheckItem` |

No function has `Scan`, wildcard actions, or access to anything except this table. SAM also attaches `AWSLambdaBasicExecutionRole` so functions can write logs; that managed policy covers all log groups in the account. A possible hardening not applied (I could not verify the exact syntax without deploying): restrict write actions to transactions with the `dynamodb:EnclosingOperation` condition key. `backend/tests/template.test.ts` fails if a function gains a wildcard, `Scan`, or a non-table resource.

## After deployment
1. Run the smoke test above.
2. Build the frontend with `NEXT_PUBLIC_API_URL` set to the stack's API URL (no trailing slash) and **without** `NEXT_PUBLIC_API_KIND`; the footer then says LIVE AWS. Also set the stack's `AllowedOrigin` parameter to the frontend's exact origin, or the browser will block the calls (CORS).
3. **Frontend hosting decision (open).** The room and reveal pages are dynamic routes, which Next.js serves with server-side rendering. On Amplify that uses SSR compute, which is the part of Amplify pricing I could not pin down. A static export (client-side routing plus an Amplify rewrite rule) would avoid SSR; it needs a small frontend change.

## Tear down
```powershell
cd infrastructure
sam delete
```
This deletes the table and all room data (`DeletionPolicy: Delete`). Also delete the SAM-managed `aws-sam-cli-managed-default` bucket's artifacts if you no longer need them, and remove any budget you created by hand.

## Known limitations
- Never deployed; DynamoDB behaviour is verified only against an emulator.
- Rate limiter fails open if DynamoDB errors; API Gateway throttling is the backstop.
- Organiser access is a bearer key, not an account. If the key is lost, so is organiser access.
- No custom domain, no WAF, no tracing, no PITR.

# Fluid Active CPU audit — Dec 24, 2026 pause (4h10m vs 4h Hobby)

Local prep only. Nothing in this branch is pushed or deployed; serving is
paused team-wide until Jan 23, 2027 (or a plan change Billy chooses).

## What can and cannot be proven

- The pause is team-wide Fluid Active CPU: 4h10m in a rolling 24h against
  the 4h Hobby allowance. Active CPU is time functions spend executing,
  not time waiting on I/O, and it sums across **every** project on the
  team, production and preview alike.
- Per-route attribution for Dec 24 is **unrecoverable**: Hobby retains
  runtime logs for 1 hour (verified Dec 25 via the Vercel connector —
  the Dec 24 log query fails with exactly that retention error). Any
  route-level claim about Dec 24 would be a guess. This audit therefore
  ranks by code shape + measured activity volume, and its first
  recommendation is instrumentation so the next spike is attributable.
- Scale check: 4h10m = 15,000 CPU-seconds. At 100ms CPU/request that is
  ~150k requests; at 500ms, ~30k; at 2s, ~7.5k. Normal founder-only use
  does not reach any of those. The burn is volume × per-request cost
  from automation, evidence, and deployment churn — not one cron.

## Measured activity in the rolling window to the pause

Window Dec 23 15:07 EST → Dec 24 15:07 EST, from the Vercel API
(deployment list per project, Dec 25):

| Project | Deployments | Notes |
| --- | ---: | --- |
| tradeos-costbook (API) | 31 | 24 production (main), 7 preview (staging) |
| tradeos-costbook-web | 29 | 22 production, 6 preview, 1 canceled |
| tradeos-forge-agent | 28 | 23 canceled by ignore-build, 5 READY |
| tradeos-forge-worker | 24 | 20 canceled by ignore-build, 4 READY |
| 6 older projects (404-tradeos, lucasreact, v0-quickestimate-ai, tradeos-storefront, 404-tradeos-pr18-smoke, vercel-sandbox-default-project) | 0 | No deployments; traffic unknown, still count toward the same pool if hit |

112 deployments in 24h. Every READY deployment is a fresh function
version: cold instances re-parse the bundle (the API imports ~50 routers
plus in-repo data modules — `supplierPrices47802.ts` alone is 1.46MB,
`abcSkuMaterialActivationBatch.ts` 0.71MB), and every evidence/browser
proof run against staging + production then pays full SSR + API fan-out
on those cold instances. Dec 24 alone merged ~22 PRs to main, each
triggering production web + API deployments, plus staging promotions.

## Ranked reductions

### 1. Cap automation volume against a CPU budget (biggest lever, process)

Merge trains already exist for deployment slots; extend the same guard
to Fluid CPU. The deployment guard (2h cadence) should also read team
usage and pause non-essential evidence/promotion when rolling-24h CPU
crosses ~50% / 75% of allowance, the same way it holds deployments.
Evidence runs (S094 performance sampling, beta-evidence, rc-smoke,
browser proofs) are the discretionary load: each S094 run samples
journeys repeatedly, cold + warm costbook search waves, and repeated
`/dashboard` loads at two viewports. Batch merges so one deployment
serves many PRs, and run full evidence once per train, not per PR.

### 2. Instrument before serving returns (attribution)

Hobby's 1-hour log retention means the next spike is again
unattributable unless something snapshots it. `request.completed`
already logs method/path/status/durationMs per API request. Options, in
order: a Vercel log drain to durable storage; or an hourly snapshot job
aggregating the last hour by route into the repo/Notion. Also snapshot
team Fluid CPU usage itself so the guard in (1) has data. Web (Next)
requests need the equivalent — today only the API logs per-request
duration.

### 3. Per-request cost: two invocations + auth + DB session (structural)

Every client API call pays twice: the web proxy route handler
(`web/src/app/api/proxy/[...path]/route.ts`) and then the Express API.
Every authenticated API request then pays JWT verification, a
membership-resolution DB read (`resolveAuthContext`), and a
request-scoped RLS transaction (`databaseSession`) — even for GETs.
Fluid PR-2/6 caching (proxy allowlist, server Data Cache) already cuts
repeat reads; the remaining structural wins are (a) widening the proxy
allowlist only where staleness is provably safe, (b) short-TTL caching
of membership resolution keyed by token subject+org with explicit
invalidation on membership change (security-sensitive — needs its own
design + two-tenant proof, not a drive-by), and (c) lazy-loading the
biggest data modules so cold starts and unrelated routes do not parse
megabytes of price tables. (c) is safe and measurable locally; do it as
its own lane with cold-start timing before/after.

### 4. Public unauthenticated surfaces (bot/scanner exposure)

Vercel Authentication is OFF on both live projects, so every preview
deployment URL ever created is a public function endpoint. Scanners
hitting old previews, `/health`, `/ready`, login SSR, and the
forge-worker dashboard all burn the same pool. Options: enable
deployment protection for previews (evidence automation then needs the
bypass mechanism — verify before flipping), and/or delete/pause the 6
dormant projects above if Billy confirms they are dead. Both are
Billy-click decisions; neither is done here.

### 5. Fixes prepped in this branch (safe, local, unpushed)

- **forge-worker `/api/queue` CDN caching.** Unauthenticated, `no-store`,
  and each cache miss fans out to ~5 GitHub calls per open PR (up to 12
  PRs); the 60s cache was per-instance only. Success responses now send
  `public, s-maxage=60, stale-while-revalidate=300` (public-repo
  evidence, already unauthenticated); errors stay `no-store`. Repeat
  hits are served by the CDN with no function invocation.
- **`/ready` single-flight.** Concurrent readiness hits each opened a
  Prisma transaction (SET LOCAL + SELECT 1 + information_schema scan, up
  to 3 attempts) on the single-connection pool. Concurrent callers now
  share one in-flight probe; nothing is cached after it settles, so
  readiness never goes stale.

### 6. Small / bounded — audited, not the cause

- **Email outbox 10-minute cadence** (GitHub Actions → production API):
  144 invocations/day, each a claim query that normally finds no rows.
  Even at 1s CPU each that is ~2.4 CPU-minutes/day. Keep — it exists so
  password-reset retries land inside the 30-minute link TTL (S074).
- **Vercel crons** are daily only (supplier sync, Athena alerts, email
  backstop, all 12:00 UTC; forge-worker daily 13:15 UTC). Staggering
  the three 12:00 jobs would reduce concurrent cold instances, not
  total CPU. Optional tidy, not a fix.
- **Crew GPS polling**: 30s interval, visible-tab only, one request per
  poll per open dashboard (~120/hour). Bounded; 60s would halve it at a
  freshness cost against the 120s stale threshold — product call, not
  prepped.
- **Knowledge publish Dec 24** (38 manifests, 9,222 passages) ran in
  GitHub Actions against the database directly — zero Fluid CPU.
  Exonerated.
- **Athena/Gemini waits** are I/O wait, not Active CPU; Fluid PR-3/4/5
  already capped timeouts, split the transaction, and coalesced writes.
  Athena context assembly and costbook search scoring are real CPU but
  per-interaction, not ambient.
- **No in-process schedulers on Vercel**: `app/index.ts` exports the
  Express app with no `listen()` and no node-cron; the supplier
  scheduler only runs in the long-lived entrypoint. No background burn
  between requests.
- **Function config**: no `maxDuration`/`memory` caps in any
  `vercel.json`. The API is one Express function, so a cap would apply
  to Athena chat and PDF generation too. Lower memory also lowers CPU
  allocation under Fluid — worth one measured experiment after serving
  returns, not a blind change now.

## Recommended order when serving returns

1. Usage snapshot + guard thresholds (1, 2) — before resuming merge
   volume, or the next pause is again a surprise.
2. Land this branch's two fixes in the first train; verify queue
   `Cache-Control` and `/ready` behavior on staging.
3. Billy decisions: preview deployment protection; dormant-project
   cleanup (4).
4. Cold-start lane: lazy-load large data modules, measure (3c).
5. Membership-cache design only with its own security proof (3b).

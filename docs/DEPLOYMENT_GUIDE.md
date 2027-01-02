---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: false
related_code:
  - app/backend/start.ts
  - app/index.ts
  - app/backend/server.ts
  - app/backend/health.ts
  - web/src/lib/api.ts
  - app/vercel.json
  - web/vercel.json
  - .github/workflows/deploy-migrations.yml
---

# TradeOS Deployment Guide

## Costbook frontend preview opt-in — proposed 2026-10-18

The Git deployment gates in both `app/vercel.json` and `web/vercel.json`
currently disable automatic Vercel deployments for unspecified branches.
The proposed frontend-only policy adds a narrowly matching
`feat/costbook-*` true allowlist to **web only**, alongside existing
`main` and `staging`, retaining `"**": false` for unrelated branches.
Vercel documents that if a branch matches both a false and a true pattern,
the true rule wins. This rule is intended to restore reviewable frontend
previews for Costbook PRs; no production branch setting is changed.

**Backend remains unchanged:** arbitrary backend feature branches must not
inherit the staging-only `DATABASE_URL` and `SUPABASE_URL` branch secrets.
Its `deploymentEnabled` stays `main`/`staging` only. Even when a Costbook
web PR preview is READY, it talks to the shared staging backend, which
may not include that PR's backend changes. To certify backend-dependent
assembly installation, deliberately deploy the reviewed code to the
dedicated staging backend under its guarded change process and verify the
exact API SHA. Never point preview at Production to make it work.

A GitHub PR change is not itself proof of a Vercel deployment. Verify the
project/branch/head SHA, READY status, Preview target, staging Supabase
project ref and backend URL before any authenticated QA. Enabling web
previews does not waive authentication, RLS or deployment protection.

## Overview

TradeOS deploys as two applications:

- `app/` — Express + TypeScript backend API
- `web/` — Next.js frontend

Production posture for RC1:

- authenticated API access through bearer JWTs
- org-scoped authorization in application code
- forced PostgreSQL row-level security in the database
- tracked Prisma migrations for schema and RLS policy rollout
- request IDs and structured JSON logs on the API

## Environment architecture

TradeOS runs three environments, each with its own Vercel deployment(s) and
its own Supabase project. Never mix credentials or connection strings
across environments — a Preview deployment must never hold a Production
secret, and Production must never be pointed at a staging dependency.

```
LOCAL
  developer machine
      |
      v
  local backend (npm run dev, app/backend/start.ts)
      |
      v
  local/self-hosted Postgres (DATABASE_URL in app/.env)

STAGING / PREVIEW
  Vercel Preview deployment (any PR branch, tradeos-costbook-web)
      |
      v
  tradeos-costbook-git-staging-billykshowalters.vercel.app
  (tradeos-costbook, deployed from the dedicated `staging` branch)
      |
      v
  TradeOS Staging Supabase — ref qfbgdkbamfaasmtjfyru

PRODUCTION
  https://app.404tradeos.com (tradeos-costbook-web, main branch)
      |
      v
  https://api.404tradeos.com (tradeos-costbook, main branch)
      |
      v
  404TradeOScostbook Supabase (Production) — ref kssaceuetdjwfqnbzhly
```

### Vercel projects

- `tradeos-costbook` — the Express backend (`app/`). Production deploys
  from `main`; the stable staging backend URL above deploys from the
  dedicated `staging` branch, which intentionally carries no application
  changes of its own (see `app/vercel.json`'s short `ignoreCommand` and its
  bounded `app/vercel-ignore-build.sh` implementation, which is path-scoped to
  `app/**` plus only the vendored knowledge-engine subdirectories
  (`packages/knowledge-engine/{exports,knowledge,schemas}/**` — the trees
  `app/scripts/vendor-knowledge-engine.js` copies and the runtime loader
  reads) for Preview deployments). The
  command stays within Vercel's configuration-schema length limit. Production
  deployments from `main` always build: Vercel's
  `VERCEL_GIT_PREVIOUS_SHA` identifies the last successful project deployment,
  which may be an equivalent Preview and therefore cannot safely suppress the
  later Production deployment.
- `tradeos-costbook-web` — the Next.js frontend (`web/`). Production
  deploys from `main`; every other branch (any PR) gets its own Preview
  deployment, all sharing the same staging-scoped Preview environment
  variables — there is no per-branch backend, by design, to avoid needing
  one staging environment per PR (see `web/vercel.json`'s `ignoreCommand`,
  path-scoped to `web/**` and `app/domain/**`).
- `tradeos-forge-agent` (`forge-agent/`) and `tradeos-forge-worker`
  (`forge-worker/`) — isolated Forge deployables. Automatic deployments are
  limited by `git.deploymentEnabled` to `main` (Production) and
  `feat/forge-*` (Preview); every other branch is disabled, so ordinary PR
  pushes no longer deploy them (2026-12-20: they burned 36 of 93 daily
  deployments). Their `vercel-ignore-build.sh` path-filters Previews to
  their own runtime tree (tests/markdown excluded) and always builds
  Production from `main`. Neither project has a staging deployment.
- Ignore-build exclusions (2026-12-20, expanded 2026-12-23): backend/frontend
  Preview path filters exclude non-runtime paths with no runtime importers —
  evidence/operator scripts, tests, markdown, plus (backend) `app/.claude/**`,
  jest configs, `.env.example`/`.gitignore`, Prisma migrations and
  `migration-manifest.json` (applied by CI, not the Vercel build;
  `schema.prisma` stays a build input), `app/db/seed/**`, the athena
  eval/perf harnesses, and every knowledge-engine tree outside the three
  vendored subdirectories; plus (frontend) eslint config/rules,
  `components.json`, and `.env.example`/`.gitignore`. The `staging` branch
  and Production from `main` (both projects) still always build, so staging
  SHA coherence and `BETA_RC_DEPLOYMENT_SHA` / `/health` correlation for
  evidence runs are unaffected; a skipped Preview never updates any alias.
  First push of a branch: when `VERCEL_GIT_PREVIOUS_SHA` does not resolve, a
  Preview (never staging or Production) diffs against the merge-base with
  `main` if that ref exists in the clone and skips only when the branch's
  whole diff vs `main` touches no build inputs; otherwise it fails open to
  a build, as before. The same first-push fallback and staging fail-open
  apply to `forge-agent/` and `forge-worker/`, so evidence/docs/workflow-only
  branches (`app/scripts/beta-evidence/**`, `docs/**`, `specs/**`,
  `.github/workflows/**`, root `scripts/**`, `tests/playwright/**`) skip
  Previews in all four projects, first push included; bundling any runtime
  change with them still builds.

### Which branches deploy where

| Branch | `tradeos-costbook` (backend) | `tradeos-costbook-web` (frontend) |
|---|---|---|
| `main` | Production (`api.404tradeos.com`) | Production (`app.404tradeos.com`) |
| `staging` | Stable Preview branch-alias URL (the shared staging backend) | Ordinary Preview deployment (not special-cased) |
| any other branch / PR | Ordinary Preview deployment (not the shared staging backend — has no working `DATABASE_URL`/`SUPABASE_URL` of its own) | Preview deployment, points at the `staging` branch's backend URL |

### Preview guard: superseded and draft-PR builds (2026-12-23)

`.github/workflows/vercel-preview-guard.yml` (logic in
`scripts/vercel-preview-guard.mjs` + `scripts/vercel-preview-guard-lib.mjs`)
bounds Preview waste under the Hobby deployment budget:

- **Superseded:** a new push to a PR branch cancels still-in-progress
  (`BUILDING`/`QUEUED`/`INITIALIZING`) Preview deployments for older SHAs
  on the same branch.
- **Draft PRs:** in-progress Previews on a draft PR's branch are canceled,
  including the head SHA. Undrafting (`ready_for_review`) redeploys a
  canceled head-SHA Preview for allowlisted projects
  (`feat/costbook-*`, `feat/forge-*`) when nothing READY or in-progress
  serves that SHA, so signed-in proof Previews work when undrafted.

`main`, `staging`, production-target deployments, and finished
(`READY`/`ERROR`/`CANCELED`) deployments are never touched. This lives in
a GitHub workflow because the Vercel ignore-build step cannot see PR
draft state and Vercel has no draft-PR deployment setting; the tradeoff
is that cancellation is reactive — a draft build that finishes before
the guard runs stays READY. The guard authenticates with the existing
`VERCEL_TOKEN` repository secret (name only; value never printed).

### Supabase projects

| Environment | Project | Ref |
|---|---|---|
| Production | `404TradeOScostbook` | `kssaceuetdjwfqnbzhly` |
| Staging/Preview | `TradeOS Staging` | `qfbgdkbamfaasmtjfyru` |

The staging project runs the same tracked Prisma migration history and the
same `tradeos_app` role-provisioning script as Production (`npm run
db:deploy`, `scripts/provision-app-role.sh`) — there is no separate staging
schema or a hand-maintained copy. Staging's confirmed `DATABASE_URL` uses the
Supavisor transaction-mode pooler. Production is required to use the same
contract, pending post-deployment verification: port `6543`, with
`pgbouncer=true&connection_limit=1&sslmode=require`, rather
than session mode on port `5432` or the direct-connection host. Transaction
mode bounds each Vercel function instance to one Prisma connection;
session-mode pool exhaustion can otherwise fail unrelated API routes once the
shared pool reaches its client limit. As defense in depth, the backend
normalizes Supabase pooler URLs to these pooling and encrypted-transport
settings when running on Vercel. Prisma's `sslaccept=strict` is not currently
enabled because Vercel rejects the pooler's self-signed certificate chain;
certificate-chain verification requires a separately validated CA rollout.
Direct/admin URLs remain unchanged and must stay limited to trusted migration
and provisioning tooling.

### Where environment variables are managed

All environment variables live in Vercel project settings, scoped per
environment (Production / Preview / Development) and, for the backend,
additionally scoped to the `staging` git branch specifically for the
staging-only secrets (`DATABASE_URL`, `SUPABASE_URL`, `AUTH_JWT_SECRET`,
`PLATFORM_PROVISIONING_SECRET`, `TRADEOS_STAGING_FIXTURE_SECRET`) so an arbitrary backend PR branch doesn't
inherit them. `app/.env.example` and `web/.env.example` document every
variable's purpose but hold no real values — they are templates, not a
source of truth for any environment's actual configuration.

**Never copy a Production secret into Preview.** If a Preview deployment is
missing a required variable, provision a fresh staging-only value (a new
role password, a new JWT secret) rather than reusing Production's. This
applies even to variables that look inert or hard to misuse — the point is
to keep the two environments' credentials from ever being the same value,
not to judge each variable's individual risk.

The manual `Repair staging Supabase auth configuration` workflow is the
bounded recovery path for the dedicated non-production `staging` backend.
It requires the exact `REPAIR_STAGING_AUTH` confirmation, fixes the Vercel
backend project and `staging` branch, writes the public TradeOS Staging
Supabase URL only to that branch's Preview scope when required, and captures
the branch's current full SHA. Before deployment, `scripts/staging-repair.mjs`
provisions or reuses exactly one managed encrypted
`TRADEOS_STAGING_FIXTURE_SECRET` scoped to the staging Preview branch. It
refuses operator-owned conflicting values, masks the secret in Actions, and
never writes the secret to retained evidence.

The repair then always creates a fresh Preview from the captured `staging`
Git SHA with the build-skip optimization disabled for that deployment. It
verifies team/project/repository ownership, polls only the returned immutable
deployment ID, and probes that immutable hostname rather than a moving alias.
Success requires matching `/health` SHA, database and schema `/ready` checks,
a 401 from `/api/v1/auth/bootstrap` for a public deliberately invalid ES256
JWT, and successful access to the dedicated synthetic staging fixture using
the secret-gated staging identity. That fixture bearer is backend-only;
browser certification still uses the real login/session path.

A sanitized `staging-repair-*` artifact retains deployment/readiness identity
only; credential values are not retained. The repair rejects branch movement,
never substitutes an older commit, cannot target Production or the Production
Supabase project, and does not rotate database or JWT secrets. It may create
the managed staging fixture secret when absent, but it does not replace an
operator-owned value or expose the generated value outside the masked runtime
environment.

### Vercel Authentication (Preview protection)

As of 2026-08-17, Vercel Authentication (SSO protection) is **disabled**
for Preview deployments on both `tradeos-costbook` and
`tradeos-costbook-web`. This is a deliberate, recorded operational
decision, not an oversight:

- The frontend's server-side code (server actions, the `/api/proxy/*` and
  `/api/documents/*` route handlers) calls the staging backend URL
  directly. With Vercel Authentication enabled, those server-to-server
  calls were blocked by the same SSO wall meant for human visitors,
  because Vercel's API only supports protecting `all`, `preview`, or
  `prod_deployment_urls_and_all_previews` — there is no "protect the
  production alias but leave Preview reachable by automation" option.
- Application security does not depend on this setting: auth is
  bearer-JWT-only (no cookies), and `app/backend/middleware/productionHardening.ts`
  already allowlists Preview origins explicitly rather than reflecting any
  origin.
- The only side effect is that each project's own raw Production
  `.vercel.app` fallback alias (not the custom domain anyone actually
  uses) is also reachable without a Vercel login. `app.404tradeos.com` and
  `api.404tradeos.com` were never covered by this setting in the first
  place — Vercel never applies Vercel Authentication to custom domains,
  regardless of this toggle.

Do not re-enable Vercel Authentication for Preview unless a Vercel
"Protection Bypass for Automation" secret (or an equivalent automation
credential) is wired into the frontend's calls to `BACKEND_API_URL` first
— re-enabling without that would silently break Preview's ability to talk
to its own backend.

## Deployment model

### Backend

The backend can run in either of these modes:

- long-lived Node process using `app/backend/start.ts`
- serverless deployment using `app/index.ts`

For long-lived deployments, the API can also run the in-process supplier sync scheduler when configured.

For serverless deployments, do not rely on the in-process scheduler. The Vercel backend uses a native Vercel Cron entry from `app/vercel.json` that calls `GET /api/cron/supplier-price-sync`. The route requires `CRON_SECRET`, parses the same explicit `SUPPLIER_PRICE_SYNC_JOBS` target list, and runs each target through the existing tenant-scoped background-session boundary.

### Frontend

The frontend is a standard Next.js app that talks to the backend over `BACKEND_API_URL`.

Server components and server actions call the backend directly on the server.
Client components use the same-origin proxy route so bearer tokens stay out of browser JavaScript.

## Merge trains and staging promotion

Adopted 2026-12-23 (founder direction: implement all five Vercel
optimizations, stay on Hobby). Ready PRs land as **one merge train per
hourly PR-queue run**, followed by **exactly one staging promotion per
train** — never merge → promote → merge → promote.

1. **Evaluate all first.** Before merging any PR, evaluate every open PR
   against the full merge bar (non-draft, genuinely green required checks
   on the exact head, current branch, zero unresolved threads, no stale
   `CHANGES_REQUESTED` review standing, no do-not-merge hold, ADR-009
   record where required) and record the train manifest: which PRs pass,
   which are held and why, and the merge order. Check the deployment
   guard first: take the rolling-24h count (limit 100/project, paged for
   completeness) and confirm sufficient reserve before merging or
   pushing anything, since both start Vercel builds. Effective regime:
   until Dec 26, 2026 21:15 EST the temporary 3x allowance applies
   (limit 300, DAY hold 240 / 60-slot reserve, NIGHT 23:00-07:00 hold
   210 / 90-slot reserve; below hold, build constantly); at/after expiry
   it auto-reverts to limit 100, DAY hold 80 / 20, NIGHT hold 70 / 30.
2. **Merge in dependency order in the same run:** base/stacked PRs before
   their dependents, migration/schema PRs before code that depends on
   them, then project-plan priority, then oldest-first. Re-verify the
   full bar immediately before each merge; a PR made behind, conflicted,
   or check-stale by an earlier train merge waits for the next train
   unless it is updated and genuinely green on its new exact head within
   the same run. A held PR does not block the rest of the train unless a
   later PR depends on it. Do not enable auto-merge as a substitute for
   the train — ready PRs land inside the run, not one-by-one outside it.
3. **Promote staging exactly once, after the train closes.** From a fresh
   worktree at `origin/staging`, merge `origin/main`, preserve the
   nine-file staging delta exactly (137+/6−; verify the delta's actual
   contents, not only its statistics — compare
   `git diff origin/main...HEAD` against the authorized staging delta
   file by file before pushing, since different changes can share the
   same counts), re-check the deployment guard count/reserve, then push with an
   explicit refspec (`HEAD:staging`), and verify the remote head with
   `git ls-remote`. If the delta cannot be preserved exactly, stop and
   record — never force it, and never attempt a second promotion in the
   same run.
4. **Alias repoint over rebuild.** Before any redeploy, retrigger, or
   empty commit, check Vercel for an existing READY deployment of the
   exact target staging SHA (both projects). If one exists, repoint the
   staging alias(es) to it instead of rebuilding; rebuild only when no
   READY deployment for the target SHA exists or it is in an error state.
   An alias can stay pinned to an old build, so verify afterwards that
   `/health` reports `commitSha` equal to the target SHA (`/ready`
   carries no SHA) and `/ready` reports `status: "ready"`.
   If the train included migrations, apply the staging migration
   workflow for the promoted SHA and confirm it succeeds before
   treating staging as serving the train — migration-dependent code
   can fail while `/ready` still reports ready, since `/ready` does not
   check every new table. Production migrations remain Billy's
   approval click.
5. **Update `BETA_RC_DEPLOYMENT_SHA` once**, to the promoted staging SHA,
   after `/health` SHA + `/ready` status verification (and staging
   migration apply, when the train carried migrations).

## Required environment variables

### Backend required

- `DATABASE_URL`
  Use the restricted application role, not the admin database user. On
  Vercel with Supabase, use the transaction pooler on port `6543` with
  `pgbouncer=true&connection_limit=1&sslmode=require`.
- `DATABASE_ADMIN_URL`
  Required for migration rollout and role provisioning.
- `APP_DB_ROLE_PASSWORD`
  Required when provisioning or rotating the restricted database role.
- `AUTH_JWT_SECRET`
  Required for local/self-hosted JWT signing and verification where Supabase JWT settings are not the only auth source.
- `PLATFORM_PROVISIONING_SECRET`
  Required if using first-owner organization provisioning.

### Backend commonly required

- `PORT`
  Defaults to `4000`.
- `TRUST_PROXY`
  Set this when the app is behind a load balancer, ingress, or platform proxy.
- `ENABLE_STRICT_TRANSPORT_SECURITY`
  Set to `true` only when all production traffic is HTTPS.
- `SUPABASE_URL`
- `SUPABASE_JWT_ISSUER`
- `SUPABASE_JWT_JWKS_URL`
- `SUPABASE_JWT_AUDIENCE`
- `AUTH_ISSUER`
- `AUTH_AUDIENCE`
- `AUTH_JWT_TTL_SECONDS` (optional; positive lifetime in seconds for locally issued access JWTs, default `3600`)
- `RLS_TRANSACTION_TIMEOUT_MS`
- `RLS_TRANSACTION_MAX_WAIT_MS`
  Defaults to `15000`. This bounds how long an authenticated request waits to
  acquire the request-scoped Prisma transaction. Keep it above Prisma's
  two-second default when `connection_limit=1` is used so parallel page-loader
  requests queue briefly instead of failing before the active request releases
  the single per-instance connection.
- `PLATFORM_PROVISIONING_ALLOWED_IPS`
- `PLATFORM_PROVISIONING_RATE_LIMIT_WINDOW_MS`
- `PLATFORM_PROVISIONING_RATE_LIMIT_MAX`

### Backend supplier sync variables

- `SUPPLIER_PRICE_SYNC_JOBS`
  Explicit JSON array of `{ orgId, userId, supplierId, label? }` targets. Required by both the one-shot runner and the Vercel Cron route.
- `CRON_SECRET`
  Required for the Vercel Cron routes (supplier-price-sync, athena-observability-alerts, email-outbox-dispatch). Use a high-entropy server-only value; Vercel sends it as `Authorization: Bearer <CRON_SECRET>`. The S074 10-minute retry cadence (Billy, 2026-12-19) runs from GitHub Actions (`email-outbox-dispatch.yml`, `*/10 * * * *`) because Vercel Hobby legacy Cron is once-per-day only; that workflow needs the same value as the repo-level GitHub secret `CRON_SECRET` (Billy places it; scheduled runs record BLOCKED until then) while the daily Vercel Cron entry remains the backstop.
- `EMAIL_OUTBOX_SEALING_KEY`
  Required for S074 durable invite/recovery/portal email delivery: base64-encoded 32 bytes, server-only, dedicated to sealing outbox payloads (AES-256-GCM, `seal_key_id` recorded per row for rotation; `EMAIL_OUTBOX_SEALING_KEY_PREVIOUS` may hold the prior key during rotation drain). Billy places the staging (Preview/staging) and production values himself before the S074 migration/code deploy reaches each environment — issuance fails closed without it, by design. Agents never generate, read, place, or print the value.
- `SUPPLIER_PRICE_SYNC_CRON_SCHEDULE`
  Optional and used only by long-lived Node deployments. If this and `SUPPLIER_PRICE_SYNC_JOBS` are set, the long-lived process starts the in-process scheduler.

The Vercel deployment does not start `node-cron`. Its production schedule is declared in `app/vercel.json`.

### Frontend required

- `BACKEND_API_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

### Frontend storage-related

- None. The private `project-files` bucket is pinned in code (audit Step 5);
  the former `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` /
  `SUPABASE_STORAGE_BUCKET_PUBLIC` overrides are no longer read.

## Local deployment flow

### Backend

```bash
cd app
npm install
cp .env.example .env
npm run db:deploy
npm run prisma:generate
npm run db:seed
npm run dev
```

### Frontend

```bash
cd web
npm install
cp .env.example .env.local
npm run dev
```

## Production rollout steps

### 1. Prepare secrets

Populate production secrets for:

- database admin connection
- restricted app-role password
- backend runtime database URL
- JWT and Supabase auth configuration
- provisioning secret
- frontend runtime variables

Do not use the admin database connection as `DATABASE_URL`.

### 2. Roll out database changes

From `app/`:

```bash
npm run db:deploy
```

This is the canonical production migration command.
It does two things:

1. runs `prisma migrate deploy` against `DATABASE_ADMIN_URL`
2. reprovisions the restricted app role if `APP_DB_ROLE_PASSWORD` is set

### Migration history reconciliation

If a production schema object already exists because it was created outside Prisma's
recorded migration history, do not rerun that SQL. First verify the live table,
constraints, indexes, forced RLS state, policies, and any related external resource
against the migration file. When the live schema matches exactly, reconcile Prisma's
history only:

```bash
npx prisma@7 migrate resolve --applied <migration_folder_name>
```

For PR #30, production project `kssaceuetdjwfqnbzhly` already contains the
`settings_asset_uploads` table and private `project-files` bucket shape described by
`20260728120000_add_settings_asset_uploads`. The migration file checksum verified for
that release gate is:

```text
0f224dc9c71ac0b61fddb4db02b8afe1789229eebc0beb97094be8bae268a761
```

The approved reconciliation command is:

```bash
npx prisma@7 migrate resolve --applied 20260728120000_add_settings_asset_uploads
```

Run it only with explicit production approval, then run `npx prisma@7 migrate status`
against the same production database before merging application code. PR #30 ships a
one-time manual workflow for this exact case:
`.github/workflows/reconcile-production-migration.yml`. It uses the `production`
GitHub Environment, maps the existing `DATABASE_ADMIN_URL` secret to Prisma's
`DATABASE_URL`, verifies the migration file checksum above, runs only the
`migrate resolve --applied` command, and then prints `migrate status`. It must not be
reused for ordinary migration deployment and must not replace `npm run db:deploy`.

### 3. Build the applications

Backend:

```bash
cd app
npm run build
```

Frontend:

```bash
cd web
npm run build
```

### 4. Deploy the backend

For a long-lived process deployment:

```bash
cd app
npm start
```

For serverless deployment, deploy the project entrypoint that uses `app/index.ts`.

### 5. Deploy the frontend

Deploy the `web/` application with its production environment variables pointed at the deployed backend.

## Proxy and HTTPS guidance

### `TRUST_PROXY`

Set `TRUST_PROXY` when the app is behind:

- a reverse proxy
- a load balancer
- ingress
- a platform runtime that forwards client IP and protocol

Examples:

- `TRUST_PROXY=1` — the Vercel value (exactly one edge hop; Billy sets
  this in Vercel Production + Preview for the backend project)
- `TRUST_PROXY=loopback`
- `TRUST_PROXY=10.0.0.0/8`

Never `TRUST_PROXY=true`: trusting every hop lets a client spoof
`X-Forwarded-For` and evade IP rate limiting, so the parser rejects
`"true"` (and /0 CIDRs, hop counts over 10, and malformed values) to
`false` with a `trust_proxy.config_rejected` warning. Unset also means
`false` — the safe default with no proxy in front. While unset behind
Vercel, the auth/portal per-account/per-token budgets still protect
each identity; only the coarse per-IP ceilings
(`AUTH_RATE_LIMIT_IP_MAX`, `CUSTOMER_PORTAL_RATE_LIMIT_IP_MAX`, default
200/15min each) are shared-egress-wide instead of per client IP.

This matters for:

- correct client IP logging
- rate limiting behavior
- provisioning IP allowlists

### HSTS

Set `ENABLE_STRICT_TRANSPORT_SECURITY=true` only when:

- the backend is reachable exclusively over HTTPS
- TLS termination is correctly configured in front of the app

Do not enable HSTS for mixed HTTP/HTTPS or local environments.

## Health checks and observability

### Health endpoint

`GET /health` returns:

- `status`
- `service`
- `version`
- `timestamp`
- `uptimeSeconds`

Use this for basic liveness checks.

### Request IDs

Every API response includes `x-request-id`.

If a caller supplies `x-request-id`, the API preserves it.
Otherwise the backend generates one.

Error responses now also include `requestId` in the JSON body.

### Structured logging

The API emits JSON logs for:

- server startup
- completed requests
- unexpected request failures
- supplier sync scheduler activity

Recommended production behavior:

- ship stdout/stderr to a centralized log sink
- index by `requestId`, `path`, and `statusCode`
- alert on repeated `request.failed` and supplier sync failures

## Supplier sync deployment choices

### Option 1: in-process scheduler

Use this only for long-lived backend processes.

Set:

- `SUPPLIER_PRICE_SYNC_CRON_SCHEDULE`
- `SUPPLIER_PRICE_SYNC_JOBS`

This starts scheduled sync execution inside the API process.

### Option 2: Vercel Cron

Use this for the Vercel backend. `app/vercel.json` schedules:

```text
GET /api/cron/supplier-price-sync
```

The first production slice runs daily at `0 12 * * *` (12:00 UTC). Vercel must have both `CRON_SECRET` and `SUPPLIER_PRICE_SYNC_JOBS` configured. Before scheduling ABC Supply, deploy the supplier-refresh-token Vault migration and reprovision `tradeos_app`; `ABC_SUPPLY_SANDBOX_REFRESH_TOKEN` remains the bootstrap/recovery value while provider rotations are stored durably in Supabase Vault. The cron route returns non-2xx when configuration is missing/invalid, credential persistence fails, or any supplier target fails, so failed runs remain visible in Vercel logs.

### Option 3: external scheduler

For other serverless/container environments, run:

```bash
cd app
npm run jobs:supplier-price-sync
```

from Kubernetes CronJob, GitHub Actions, ECS scheduled task, systemd timer, or host cron. The one-shot runner exits non-zero if any configured target fails.

## Security checklist

- `DATABASE_URL` uses the restricted role, not the admin role.
- Vercel's `DATABASE_URL` must use Supabase transaction pooling on port `6543`
  with `pgbouncer=true&connection_limit=1&sslmode=require`;
  session pooling on port `5432` must not be used by serverless runtime
  instances. Confirm the active Production deployment after rollout.
- `DATABASE_ADMIN_URL` is available only to deploy tooling and trusted operators.
- Supabase Vault is installed before enabling ABC serverless scheduling; `tradeos_app` receives only execute access to the private credential wrapper functions, never direct Vault table/view access.
- `PLATFORM_PROVISIONING_SECRET` is high entropy and rotated when needed.
- provisioning routes are also protected by network controls.
- `TRUST_PROXY` is set correctly for the deployment topology.
- HSTS is enabled only on fully HTTPS production deployments.
- JWT and Supabase auth settings match the active environment.

## Verification checklist after deploy

### Backend

1. `GET /health` returns `200` (liveness).
2. `GET /ready` returns `200` with `status: "ready"` (database-aware readiness; see `docs/PRODUCTION_HEALTH.md`).
3. signup/login or a known authenticated route succeeds.
4. one authenticated read route and one authenticated write route succeed.
5. a forced-RLS cross-org access attempt is denied.
6. logs include request IDs and structured request completion entries.

### Frontend

1. login loads and submits successfully.
2. dashboard renders with authenticated data.
3. customer and project pages resolve without backend proxy errors.
4. a PDF download route works.
5. project workspace renders photos/documents according to storage bucket visibility rules.

## Rollback guidance

### Application rollback

If a backend or frontend deploy is unhealthy but the database schema is still compatible:

1. roll back the application artifact
2. keep the database at the current migration level
3. verify health, auth, and key read/write routes

### Migration rollback

Prefer roll-forward over destructive rollback.

Because migrations include RLS and privilege-related DDL, rollback should be treated carefully:

1. stop new deploys
2. assess whether the failure is application-only or schema-related
3. if schema changes must be reversed, create a corrective forward migration where possible
4. avoid manual destructive changes outside tracked migrations unless incident response absolutely requires it

## RC1 known operational risks

- Supplier sync infrastructure is real, but live supplier feed ingestion is still not production-complete unless a real connector is added.
- Provisioning IP allowlists depend on correct proxy configuration and should not be the only network protection.
- `/health` is a dependency-free liveness probe; `/ready` is the database-aware readiness probe. See `docs/PRODUCTION_HEALTH.md` for the full contract and repair-agent triage order.

## Pre-release command checklist

Backend:

```bash
cd app
npm test
npm run test:integration
npm run lint
npm run build
```

Frontend:

```bash
cd web
npm run lint
npm run build
```

RC1 should not be considered deployment-ready until these commands pass in the release candidate environment.

### Responsive authentication evidence

The RC authentication runner uses the visible account control: below the 1536px
desktop breakpoint it opens the Control Dock More menu before Sign out. It
still requires redirect to login and denial of a subsequent protected request.
Database readiness alone does not certify this lifecycle.

## Staging public configuration evidence

The proposed `GET /api/staging-runtime-identity` web endpoint exposes only
validated public binding metadata on Vercel Preview builds of branch `staging`.
It returns 404 elsewhere and sanitized 503 on missing/mismatched configuration.
Correlate its commit/project/backend fields with Vercel metadata and API health
and readiness. It cannot certify service-role keys, JWT secrets or tenant access.
See [runtime parity and the protected release sequence](operations/staging-runtime-parity.md).

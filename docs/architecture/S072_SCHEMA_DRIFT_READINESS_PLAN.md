---
status: ready
owner: platform
last_verified: 2026-11-29
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/ARCHITECTURE.md
  - docs/testing/FRONTEND_BACKEND_CONNECTION_MATRIX.json
  - docs/architecture/S071_DEPLOYMENT_IDENTITY_PLAN.md
  - docs/architecture/S073_RLS_COVERAGE_EVIDENCE.md
related_code:
  - app/backend/health.ts
  - app/backend/server.ts
  - app/prisma/migrations/
  - app/scripts/beta-evidence/lib/deployment-identity-contract.mjs
  - app/tests/rls.integration.ts
  - app/tests/databaseSecurityHardening.migration.test.ts
  - scripts/staging-expenses-migration.mjs
  - .github/workflows/deploy-staging-migrations.yml
  - .github/workflows/staging-orchestrator.yml
---

# S072 — Schema Drift and Readiness Gate Plan

## Outcome

S072 must extend the existing readiness checks so frontend-critical schema
drift is detected before traffic reaches an incompatible
backend/database pair: the migration head and the critical contract
checks fail the deployment safely, with actionable, non-secret
diagnostics, instead of letting the first frontend-critical request
fail per call.

This sprint is readiness-gate work over the checks that already exist on
current `main`. It is **not** a migration, a deployment pipeline, or a
production change, and it does **not** authorize applying a migration,
rolling one back, or widening any database access.

## Readiness reconciliation

- Dependencies: S071 (`DONE` through merged PR #1096, `f1cf85f0`, and
  live evidence — positive Beta Evidence run 46212824726 passed
  2026-11-28, negative fail-closed evidence 6/6 passed 2026-11-25;
  promoted to DONE by governance PR #1184, 2026-11-28). There is no
  other implementation dependency to satisfy.
- Current `main` at readiness start is `a7fd847f` (governance PR #1184,
  merged 2026-11-28).
- Live GitHub overlap rechecked 2026-11-29: the sole open PR is draft
  #1148 (Figma token/component drift audit, disjoint scope, founder
  hold); no remote branch implements S072; no live S072 lane exists.
- Why this repair exists: PR #1184 promoted S072 to `READY` by flipping
  the backlog status, but recorded no plan, no readiness contract, no
  Bible section, and no Command Center section, and left the backlog's
  "Next Eligible Sprint" tail stating S072 is `PLANNED` and S071 is
  `IN_REVIEW`. Per the protocol rule 3, a `READY` record that is
  incomplete is repaired in a governance-only PR before implementation.
  This plan is that repair; no S072 implementation ships in it.
- What already exists on current `main` (verified in code):
  - `/ready` (`GET /ready`, unauthenticated, 200 when `ready`, 503
    when `not_ready` — `app/backend/server.ts`) reports database
    connectivity and the non-secret data-plane `projectRef`
    (`app/backend/health.ts`, `resolveDatabaseProjectRef`).
  - `/ready` already carries a schema check: `checkReadiness` probes
    `information_schema.columns` for a hardcoded
    `DASHBOARD_SCHEMA_REQUIREMENTS` list (13 `table.column` pairs —
    corrected 2026-11-30; the readiness record said 15, but the array
    on `main` contains 13:
    `estimates`/`invoices`/`contracts` tax and amount columns,
    `job_expenses` payment/responsibility/receipt/idempotency/voided
    columns, `job_expense_events.expense_id`). Any missing column
    returns `not_ready` with the missing names listed — names only,
    no values, no credentials.
  - The probe is bounded: one transaction, `SET LOCAL
    statement_timeout = '5s'`, a 5 s application-level race, and an
    explicit `maxWait` matching the outer race, so a hung database
    fails fast with 503 instead of holding the function.
  - S071's canonical identity contract
    (`app/scripts/beta-evidence/lib/deployment-identity-contract.mjs`)
    already consumes `/ready` (commit, environment, backend host,
    data-plane identifier) in the S059/S068/S069 evidence gates and
    the staging orchestrator correlation.
  - Migration-ledger reads already exist outside the runtime: the
    staging orchestrator and `deploy-staging-migrations.yml` query
    `public._prisma_migrations` from their privileged workflow path
    (counts, finished/rolled-back state, named migrations), and
    `scripts/staging-expenses-migration.mjs` does the same.
  - The S051 connection matrix
    (`docs/testing/FRONTEND_BACKEND_CONNECTION_MATRIX.json`) is the
    journey inventory for which frontend reads are release-critical.
- What is missing — the gap S072 closes:
  - The migration-head comparison exists only on the staging path,
    not as a shared gate: the staging orchestrator already compares
    the ledger against the repository inventory (step "Verify Prisma
    ledger against the repository inventory": applied count,
    unfinished count, and exact applied-name-set match against the
    `app/prisma/migrations/` checkout; mismatch fails the
    orchestrator run). There is no shared manifest for that
    comparison — each workflow re-derives the inventory — and there
    is no equivalent comparison on the production path:
    `deploy-migrations.yml` and
    `reconcile-production-migration.yml` perform no ledger-vs-
    inventory comparison, so a production deployment whose code
    expects a migration that was never applied is gated only by the
    runtime `/ready` signal. A deployment whose code expects a
    migration that was never applied is `ready` as long as the 13
    hardcoded columns happen to exist.
  - The schema check is a hardcoded list, not a contract: a migration
    that adds, renames, or drops a column a frontend-critical read
    needs — and that is not one of the 13 pairs — is invisible to
    `/ready` until a request fails.
  - The runtime **cannot** read the migration ledger itself, by
    design: `app/tests/rls.integration.ts` proves the runtime app
    role's `SELECT` on `public._prisma_migrations` is rejected
    ("keeps Prisma migration history inaccessible to the runtime
    role"), and `app/tests/databaseSecurityHardening.migration.test.ts`
    records the revoke. A `/ready` that queried the ledger through
    the pooled runtime role would fail closed on permissions, not on
    drift — so the migration-head check cannot be a runtime query.
- What S072 still must prove: that a deployment whose tracked
  migrations are not all applied, or whose frontend-critical contract
  columns are not all present, reports `not_ready` with actionable,
  non-secret diagnostics (pending migration names, missing
  `table.column` pairs) before it is accepted as the staging or
  production head — and that a matching deployment reports `ready` —
  without widening database access, applying a migration, or adding a
  pipeline.

## Fail-safe semantics — what the gates can and cannot hold

No platform mechanism in this repository holds Vercel alias traffic
on a readiness check: Vercel assigns the alias when the deployment
reaches READY, independent of the orchestrator or `/ready`. The
plan's gates are therefore workflow verdicts plus a runtime signal,
not a platform traffic block, and must not be described otherwise:

- Runtime contract check: `/ready` reports `not_ready` (503) while
  drift is detected, in every environment the runtime serves.
  Operators, the staging orchestrator, and evidence automation treat
  `not_ready` as do-not-promote / do-not-capture; it is a signal, not
  an enforced traffic hold.
- Deployment-time comparison: the staging orchestrator verdict fails
  the run when the ledger mismatches — the staging head is not
  accepted and no evidence is captured. The production-path
  comparison step the implementation must add fails its workflow the
  same way. Until that step exists, production coverage is the
  `/ready` signal only — an explicit limit recorded here, not a gap
  hidden by a general before-traffic claim.

## Authoritative scope discovery

The implementation must derive the build set from current code, not memory:

1. Start with the runtime readiness surfaces (`app/backend/health.ts`,
   `app/backend/server.ts`): what `/ready` already publishes, what
   each check's source is, and where a generalized contract check
   belongs without changing the probe's 5 s budget or response
   discipline. Any new field must be a public identifier (migration
   name, `table.column` pair, counts) — never a credential, token,
   URL with embedded credentials, or env inventory.
2. Trace the existing schema requirement list
   (`DASHBOARD_SCHEMA_REQUIREMENTS`): which frontend-critical reads
   each pair protects, and reconcile it against the S051 connection
   matrix (`docs/testing/FRONTEND_BACKEND_CONNECTION_MATRIX.json`)
   to derive the frontend-critical contract — the full
   `table.column` set the release-critical reads require. Every
   addition or removal against the current 13 pairs must be recorded
   explicitly with the matrix entry or read that justifies it.
3. Trace the migration ledger paths (`deploy-staging-migrations.yml`,
   `staging-orchestrator.yml`,
   `scripts/staging-expenses-migration.mjs`): the orchestrator's
   "Verify Prisma ledger against the repository inventory" step
   already performs the comparison on the staging path (applied
   count, unfinished count, exact applied-name-set match; mismatch
   fails the run). The implementation generalizes that step into a
   shared comparison driven by one build-time manifest of the
   tracked migration folders (generated from
   `app/prisma/migrations/`, CI-verified to match the folders
   exactly) instead of each workflow re-deriving the inventory, and
   adds the same read-only comparison as a pre-step on the
   production promotion path, which today has none. The rule is
   per migration, not per ledger row: pending (tracked, not
   applied), applied-untracked, and unfinished entries fail closed,
   and a migration with no effective applied row fails closed — but
   a historical rolled-back row does not fail when the same
   migration has a later applied row (Prisma records the recovery
   as a separate row; the orchestrator's error text and
   `staging-job-handoff-migration.test.mjs` already establish this).
4. Trace the consumers: the S071 identity contract, the staging
   orchestrator, and the S059/S068/S069 evidence gates all read
   `/ready`. New `/ready` fields must be additive; the S071
   contract tests must pass unchanged. The deployment-time
   migration-head gate must slot into the existing
   staging/promotion path without changing what that path promotes
   or how it applies migrations.
5. Trace the boundary with S046 (migration deployment gate,
   `PLANNED`, dependencies S039/S045 `BLOCKED`): S072 detects drift
   and blocks the deployment; S046 owns the approval, ordering,
   rollback, and failure-handling runbook for applying migrations.
   S072 must not write that runbook, apply a migration, or change
   migration ordering.

## Required evidence fields

Each build step must record:

- the check verified (migration head, frontend-critical contract) and
  its source (build-time manifest vs ledger read, `information_schema`
  probe vs hardcoded list);
- the expected value and where it came from (tracked migration
  folders, S051 matrix entry, current requirement list);
- the mismatch/missing case and the fail-closed outcome (`not_ready`
  with names listed; orchestrator or production-path verdict failed;
  staging head not accepted; no evidence captured as passing);
- the deployment(s) the gate ran against and the pre/post-promotion
  verification result;
- proof that no secret, env inventory, or credential was fetched,
  decrypted, asserted, or retained, and that no migration was
  applied or rolled back by this sprint.

## Bounds

- No migration is applied, rolled back, or reordered. S072 detects
  and blocks; S046 owns the migration runbook.
- No widening of the runtime role's database access. The runtime
  role's revoked access to `public._prisma_migrations` is a security
  hardening, not a gap to repair in this sprint; granting the runtime
  role ledger access requires a separate security decision.
- No new deployment pipeline, hosting change, or trust boundary.
  S072 binds the readiness and promotion paths that already exist;
  it does not re-platform them.
- No secret is fetched, decrypted, asserted, or retained by new
  S072 code, evidence, or diagnostics. Diagnostics carry migration
  names, `table.column` pairs, and counts only. This restriction
  does not forbid reusing the existing privileged ledger path: that
  path's database authentication is already governed by the staging
  and production GitHub Environments, and S072 adds no new secret
  handling to it.
- No silent fallback: a missing, unparseable, or mismatched manifest,
  contract column, or per-migration ledger state fails the check. A
  migration with no effective applied row fails; a historical
  rolled-back row with a later applied row does not. The gate never
  substitutes a guessed value, a stale attestation, or a different
  deployment's state.
- No new role, permission, auth/RBAC/RLS policy, schema/migration
  authored by this sprint, or production data change is authorized by
  this promotion. The build-time manifest is generated data derived
  from the tracked folders, not a migration.
- The probe budget does not grow: the runtime contract check stays
  inside the existing 5 s statement timeout and 5 s race.

## Founder-decision boundary

NO for the bounded detection work above. YES before any production
migration application, any change to which environments the gate
blocks, any widening of the runtime role's ledger access, any
auto-rollback, or any production database change. S046's separate
migration-gate decision is not a dependency of S072 and is not decided
by this promotion. S078's and S080's separate decisions are not
dependencies either; S072 is their dependency, not the reverse.

## Required validation

- Focused unit tests for the generalized contract check: each
  present/missing column case, each manifest/ledger mismatch case
  (pending, applied-untracked, unfinished, rolled-back), and
  no-secret handling (diagnostics carry names and counts only).
- Manifest determinism: a CI check proving the generated manifest
  matches the tracked `app/prisma/migrations/` folders exactly; a
  stale manifest fails the build, never the deployment at runtime.
- Disposable-PostgreSQL integration: a database with a subset of
  migrations applied reports `not_ready` (pending names listed); the
  same database with all tracked migrations applied reports `ready`;
  an applied-untracked or unfinished entry reports `not_ready`; a
  historical rolled-back row with a later applied row for the same
  migration reports `ready`.
- The S071 identity contract tests pass unchanged (additive `/ready`
  fields only).
- `git diff --check`; `npm run pr:preflight -- --base origin/main`;
  `npm run pr:test`; `npm run docs:test`;
  `npm run docs:check -- --base origin/main`;
  `(cd app && npm test && npm run lint && npm run build && npm run test:integration)`;
  applicable web test/lint/build lanes where touched; exact-head CI.
- Live non-production evidence after staging promotion: staging
  `/ready` with a matching manifest reports `ready`; the negative
  case is proven by the disposable-PostgreSQL rehearsal, not by
  mutating staging — no staging database is ever left a migration
  behind for the sake of a negative test.

## Implementation status

Implemented 2026-11-30 in branch `feat/s072-schema-drift-readiness-gate`
(base main `54f2f7aa`), by the 03:00 sprint runner. Implementation PR #1186 merged 2026-11-30T09:46:50Z as squash `8de6b7e6` (head `71ed200b`, base main `54f2f7aa`); 37/37 exact-head checks green, 0 unresolved threads, CodeRabbit review dismissed after the TLS + missing-ledger repair (commits `ff1a5df6`, `71ed200b`).
Live non-production evidence (staging `/ready` with a matching manifest
reporting `ready`) still owed after staging promotion.

### Review repair (CodeRabbit, PR #1186, 2026-11-30)

- **TLS preserved on the admin read (Major):** `readLedgerRows` stripped
  the whole query string from `DATABASE_ADMIN_URL`, which would have
  dropped `sslmode` and let the production-path read fall back to libpq's
  `prefer` default. It now removes only the Prisma `schema` key and
  forces `sslmode=require` on the URL plus `PGSSLMODE=require` in the
  psql environment — but only on Supabase-managed hosts, where SSL is
  always available. Forcing `require` unconditionally broke the
  disposable-PostgreSQL rehearsal in CI (postgres:16-alpine, SSL off:
  all 4 `ledgerCli` tests failed on connection) while passing locally
  only because the local install had SSL on; disposable/local targets
  keep the URL's own `sslmode`, if any, and no `PGSSLMODE` override.
- **Absent ledger decided (Minor):** a target with no
  `public._prisma_migrations` relation is treated as zero applied
  migrations — the deploy step creates the ledger, so a first deployment
  or recovery onto a fresh target is not blocked at the pre-deploy gate;
  strict mode still fails closed (every tracked migration pending), and
  connection/permission failures still throw. The decision is recorded
  here, in the script header, and in the `deploy-migrations.yml`
  pre-deploy comment.

### Count corrections (verified against code, not the plan text)

- The `/ready` schema check covered **13 pairs, not 15**: 2 estimates +
  3 invoices + 3 contracts + 4 job_expenses + 1 job_expense_events
  (`app/backend/health.ts`, counted from the array). The plan, backlog,
  Bible, and Command Center readiness records all said "15"; corrected
  here and in `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md`.
- The migration inventory is **92 tracked folders, not 93** (93
  directory entries including `migration_lock.toml`, which is not a
  migration). The generated manifest lists 92.

### What was built

- **Generalized `/ready` contract** (`app/backend/health.ts`):
  `DASHBOARD_SCHEMA_REQUIREMENTS` is now the exported
  `FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` with **34 pairs**: the 13
  retained plus 21 Tier-1 additions, each with an explicit named read or
  write in a release-critical journey — the same evidential bar as the
  original 13. Derivation record:
  `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md` (matrix action
  or live route, reading code, adding migration per pair; Tier-2
  exclusions with rationale; the expense pairs are route-justified, not
  matrix-justified, because the S051 matrix predates the expense
  tables). `scripts/validate-s072-schema-contract.mjs` keeps the record
  and the code in lockstep (wired into `npm run pr:test`). Probe
  unchanged: one transaction, 5 s statement timeout, 5 s race.
  `/ready` gains the additive `checks.schema.checkedColumns` field (34);
  the S071 identity contract reads only status/database/projectRef and
  its tests pass unchanged.
- **Build-time migration manifest**
  (`app/prisma/migration-manifest.json`, 92 entries) generated by
  `scripts/generate-s072-migration-manifest.mjs` from the tracked
  `app/prisma/migrations/` folders. `npm run s072:manifest:check` fails
  the build on a stale manifest, never the deployment at runtime; wired
  into `npm run pr:test`.
- **Shared manifest-vs-ledger comparison**
  (`scripts/compare-migration-ledger.mjs`): per-migration fail-closed —
  pending, applied-untracked, unfinished, and duplicate-applied rows
  fail; a historical rolled-back row with a later applied row does not.
  Diagnostics carry migration names and counts only. The staging
  orchestrator preflight and the staging deploy workflow's ledger step
  are generalized onto it (the orchestrator's `preflight-static` job now
  verifies the committed manifest instead of re-deriving a count, and no
  longer emits `migration_count`).
- **Production promotion path** (`.github/workflows/deploy-migrations.yml`,
  previously no comparison): a pre-deploy gate in `pre-deploy` mode
  plus a strict post-deploy verification. The pre-deploy mode is
  deliberate: pending migrations are the deployment's work list, so a
  strict gate before the deploy step would fail every deploy and could
  never pass. Applied-untracked, unfinished, and duplicate-applied rows
  still fail the pre-deploy gate; the post-deploy strict step closes the
  loop. This closes the plan's recorded limit ("until that step exists,
  production coverage is the `/ready` signal only") for the deployment
  path. The one-time `reconcile-production-migration.yml` workflow is
  unchanged (out of scope; it performs no comparison and this sprint
  does not change it).
- No migration applied, rolled back, or reordered; no runtime-role
  ledger access widened (the runtime role's revoked access stands); no
  new deployment pipeline, hosting change, or trust boundary; no new
  secret handling (the comparison reuses the existing privileged
  `DATABASE_ADMIN_URL` path); no new role/permission, auth/RBAC/RLS
  policy, schema/migration, or production data change.

### Evidence

- Unit: `app/tests/health.test.ts` 12/12 (ready with all 34 pairs;
  missing original/expense/generalized pairs fail closed;
  `checkedColumns: 34` asserted). Script tests 14/14 (manifest) +
  4/4 (contract validator) + 5/5 (workflow behavior) via
  `npm run pr:test` wiring.
- Disposable PostgreSQL (`app/tests/s072.readiness.integration.ts`,
  5/5): subset database (prefix of migrations through
  `20260811150000_restrict_costbook_equipment_writes`) reports
  `not_ready` with the 31 missing contract columns listed; the ledger
  comparison lists every pending migration by name and pre-deploy mode
  allows them; a historical rolled-back row with a later applied row
  does not fail; applied-untracked and unfinished rows fail closed;
  the fully applied database reports `ready` through the runtime role
  and the strict comparison matches the manifest. Rehearsed locally
  against PostgreSQL 16 provisioned by the real
  `deploy-migrations.sh` path (92/92 applied); the suite is
  environment-gated to the disposable local tradeos_test database and
  fails closed elsewhere. Note: the subset rehearsal applies migration
  SQL directly with psql and records ledger rows itself (checksum =
  sha256 of the migration file, as Prisma records); it is a rehearsal of
  the gate, not of `prisma migrate deploy`.
- Full validation recorded in the implementation report (exact-head CI
  still owed on the PR).

### Remaining risks / follow-ups (not in this sprint)

- The contract list is deliberately not exhaustive: bare Prisma reads
  make any column of a bare-queried model breaking, and whole tables
  read via bare `include:` are invisible to any column list. The
  migration-head gate is the scalable cover; converting detail reads to
  explicit selects (the `#1093` queue pattern) is the durable follow-up.
- Live staging `/ready` with a matching manifest reporting `ready`
  still owed after merge + staging promotion; the negative case is
  proven by the disposable-PostgreSQL rehearsal, not by mutating
  staging — no staging database is ever left a migration behind.
- The S051 matrix has no expense journey; extending it is follow-up,
  not part of this sprint.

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
    `DASHBOARD_SCHEMA_REQUIREMENTS` list (15 `table.column` pairs:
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
  - No migration-head check exists anywhere the deployment is gated:
    nothing compares the applied migration set against the tracked
    migration folders (93 folders in `app/prisma/migrations/` at
    readiness start, latest
    `20261127050000_add_athena_org_daily_spend`). A deployment whose
    code expects a migration that was never applied is `ready` as
    long as the 15 hardcoded columns happen to exist.
  - The schema check is a hardcoded list, not a contract: a migration
    that adds, renames, or drops a column a frontend-critical read
    needs — and that is not one of the 15 pairs — is invisible to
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
  `table.column` pairs) before traffic is routed to it — and that a
  matching deployment reports `ready` — without widening database
  access, applying a migration, or adding a pipeline.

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
   addition or removal against the current 15 pairs must be recorded
   explicitly with the matrix entry or read that justifies it.
3. Trace the migration ledger paths (`deploy-staging-migrations.yml`,
   `staging-orchestrator.yml`,
   `scripts/staging-expenses-migration.mjs`): which privileged path
   already reads `_prisma_migrations`, and where a build-time
   manifest of the tracked migration folders (generated from
   `app/prisma/migrations/`, CI-verified to match the folders
   exactly) can be compared against that ledger read — so the
   migration-head comparison happens at deployment/promotion time
   through the existing privileged path, not through the runtime
   role. Pending (tracked, not applied), applied-untracked, and
   unfinished/rolled-back entries must each fail closed.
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
  with names listed, promotion blocked, no traffic routed, no
  evidence retained as passing);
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
- No secret is fetched, decrypted, asserted, or retained. Diagnostics
  carry migration names, `table.column` pairs, and counts only.
- No silent fallback: a missing, unparseable, or mismatched manifest,
  ledger entry, or contract column fails the check. The gate never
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
  an applied-untracked or unfinished entry reports `not_ready`.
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

Readiness repair only (governance-only PR #1185, 2026-11-29, base main
`a7fd847f`): this plan, the backlog S072 readiness contract below,
the Bible and Command Center readiness records, and the correction of
the stale backlog "Next Eligible Sprint" tail. No S072 implementation
ships in this branch. Implementation follows in a separate branch
after this PR merges.

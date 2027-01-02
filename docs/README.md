---
status: current
owner: platform
last_verified: 2026-10-02
source_of_truth: true
related_code:
  - AGENTS.md
  - README.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/CI_ACCELERATION.md
  - .github/pull_request_template.md
  - .github/PULL_REQUEST_TEMPLATE/
  - .github/ISSUE_TEMPLATE/
  - .github/labels.yml
  - docs/DOC_OWNERSHIP.yml
  - docs/DEPLOYMENT_GUIDE.md
  - packages/knowledge-engine/README.md
  - app/backend/server.ts
  - app/domain/contracts.ts
  - app/prisma/schema.prisma
  - scripts/pr-preflight.mjs
  - scripts/pr-body-check.mjs
  - scripts/sprint-state-check.mjs
  - scripts/live-sprint-evidence-check.mjs
  - scripts/__tests__/pr-preflight.test.mjs
  - scripts/__tests__/pr-body-check.test.mjs
  - .github/workflows/docs-consistency.yml
  - .github/workflows/reconcile-production-migration.yml
  - .github/workflows/reconcile-staging-invoice-expand.yml
  - .github/workflows/verify-repository.yml
  - .github/workflows/deploy-migrations.yml
  - .github/workflows/dependabot-patch-automerge.yml
  - .github/workflows/pr-maintenance.yml
  - .github/workflows/dependency-review.yml
  - .github/workflows/workflow-security.yml
  - .github/workflows/nightly-repository-health.yml
  - .github/workflows/preview-smoke-check.yml
  - .github/workflows/preview-database-url-drift.yml  # drift issues are filed unlabeled (the type:bug/area:backend labels do not exist as GitHub labels)
  - .github/workflows/storage-bucket-policy-verify.yml  # nightly read-only bucket/policy assertion; scheduled production BLOCKED until PRODUCTION_STORAGE_VERIFY_DATABASE_URL is provisioned via secret-rotation reader jobs (#1477)
  - .github/workflows/storage-policy-matrix-local.yml  # Suite B local lane: disposable Supabase stack + anon/authenticated/service Storage matrix probe on PRs touching storage code/migrations
  - .github/workflows/storage-policy-matrix-staging-probe.yml  # Suite B staging probe: nightly + dispatch, synthetic self-cleaning objects; BLOCKED until owner provisions STAGING_SUPABASE_ANON_KEY / STAGING_SUPABASE_SERVICE_ROLE_KEY in the staging environment
  - .github/workflows/email-outbox-dispatch.yml  # S074 10-minute retry cadence (Billy Dec 19); records BLOCKED until owner places repo secret CRON_SECRET; daily Vercel Cron backstop
  - .github/workflows/secret-rotation.yml  # CI-generated secret rotation (Billy Dec 20); allowlist only incl. Layerbase reader -> abc-sandbox env secret, storage-verify reader -> repo secret (#1477, staging rehearsal + owner-approved production), knowledge importer -> per-environment secret (tradeos_importer provisioning, staging + owner-approved production), and staging CRON_SECRET -> Vercel Preview/staging + GitHub staging environment secret (preflight dummy write/delete, repo-secret sync refused), dispatch from main, values never seen by agents/humans; Vercel upsert confirmed by updatedAt advance; see docs/SECRET_ROTATION_RUNBOOK.md
  - .github/workflows/knowledge-import.yml  # runtime visibility probed by connecting as tradeos_app (admin SET ROLE denied); publish reviewer-approved knowledge manifests (knowledge-manifests/, DOE Building America first) to staging/production as tradeos_importer with acceptance checks; dispatch from main, production waits on owner environment approval; see docs/SECRET_ROTATION_RUNBOOK.md Batch mode (`mode=batch-all`, Billy 2026-12-24) publishes all 38 approved manifests in order in one job under one production approval, digests pinned, preflight first, fail-stop; membership is the explicit `knowledge-manifests/batch-registry.json` allowlist (no auto-discovery; unregistered manifest directories fail-stop), preview with `node scripts/knowledge-import-batch-list.mjs --dry-run`.
  - .github/workflows/backup-nightly.yml  # DB + storage age-encrypted to Cloudflare R2, pg_dump pinned to PG17; nightly schedule + 26 h freshness watchdog/alert issues + retention pruning (Dec 29) merge dark behind the `BACKUP_NIGHTLY_ENABLED` repository variable — nothing runs on schedule until Billy enables R2, places secrets, a manual restore drill passes from main, and he sets the variable to `true`; production backup job uses reviewer-free main-only `backup-production` environment, drill stays on gated `production`; see docs/operations/BACKUP_NIGHTLY_WORKFLOW.md; Dec 31 rclone `no_check_bucket=true` + region `auto` on all R2 jobs (bucket-scoped token cannot CreateBucket)
  - .github/workflows/athena-staging-test-alert.yml  # dispatch-only marked Athena test alert via staging alias (?test=true, environment: staging, SEND_ATHENA_TEST_ALERT confirmation); counts/status summary only; inbox observation still required for delivery PASS
  - docs/SECRET_ROTATION_RUNBOOK.md  # one-time token placement + sealing-key/CRON_SECRET/Layerbase-reader rotation procedures
  - .github/workflows/sprint-governance.yml
  - .github/workflows/migration-safety.yml
  - .github/workflows/provision-staging-s052-identities.yml
  - .github/workflows/s036-index-evidence.yml
  - app/scripts/s036-index-evidence.sh
  - .github/workflows/stale-pr-check.yml
  - .github/workflows/s027-browser-evidence.yml
  - .github/workflows/s059-browser-evidence.yml
  - .github/workflows/s068-browser-evidence.yml
  - .github/workflows/s069-browser-evidence.yml
  - .github/workflows/docs-reconciliation.yml
  - .github/workflows/merge-readiness.yml
  - .github/workflows/merge-queue.yml
  - .github/merge-queue-ruleset.json
  - scripts/merge-queue.mjs
  - .github/workflows/pr-commander.yml
  - scripts/pr-commander.mjs
  - scripts/pr-commander-lib.mjs
  - scripts/review-verdict.mjs
  - docs/PR_COMMANDER.md
  - docs/PR_COMMANDER_CONFIGURATION.md
  - .github/workflows/f3-supplier-price-refresh.yml  # weekly dry-run F3 refresh report (Jones & Sons fetch + Menards resolved-identifier identity check) + deduped lapse alert issue; never writes the corpus
  - .github/workflows/nightly-full-regression.yml
  - .github/workflows/workflow-health-report.yml
  - .github/workflows/rc-smoke.yml
  - .github/workflows/repair-rc-beta-vercel.yml
  - .github/workflows/abc-catalog-rls-evidence.yml
  - .github/workflows/logo-backfill-staging-evidence.yml
  - .github/workflows/backup-secrets-transfer.yml (one-off masked BACKUP_* secret placement, Billy Dec 30)  # one-off, delete after use
---

# TradeOS Documentation

S096/S098 DONE (2026-12-30): integration batch PR #1789 merged as squash `0e613cb1f`; retained nightly/RC run (S096) and retained staging s098 run + dispatcher-fixture provisioning (S098) are post-hoc certification, recorded in `docs/SPRINT_BACKLOG.md`.


S096 update (2026-12-30, lane D): scheduled full-regression evidence implemented — nightly cron + release-candidate dispatch with exact-SHA identity guard, identity/app-unit/integration-RLS/migration/browser/web jobs, redacted diagnostics + run manifests (`scripts/s096-regression.mjs`), stale artifacts fail, flaky ownership explicit, read-only/no secrets/no production mutation. DONE on merge (merged=DONE); first retained nightly/RC run is post-hoc certification. Contract: `docs/testing/S096_SCHEDULED_FULL_REGRESSION.md`.
S098 update (2026-12-30, lane D): multi-role multi-viewport contractor evidence implemented as bounded `s098` beta-evidence scenario (owner/admin/dispatcher/technician/customer matrix, console/network + credential scan + tenant denial, validator-gated; dispatcher fixture unprovisioned = exact gap, retained staging run post-hoc). DONE flip follows merge (merged=DONE). Contract: `docs/testing/S098_MULTI_ROLE_EVIDENCE.md`.


## Invited beta readiness

[Invited beta operations](operations/INVITED_BETA.md) records the founder-approved free 1–3-business Estimate→Proposal/PDF scope, remaining blockers, evidence procedure, onboarding and stop criteria. The existing [Beta Evidence](testing/BETA_EVIDENCE.md) workflow gains an opt-in `beta_pdf` scenario; it is source support, not release approval or a passed deployed run.

## Production migration destination preflight — draft hardening proposal (2026-11-12)

A separate unmerged security change proposes a fail-closed, pre-DDL destination check for `.github/workflows/deploy-migrations.yml`. It validates the protected main-branch ref and confirms that the elevated PostgreSQL URL targets production Supabase project `kssaceuetdjwfqnbzhly` (in `us-west-2`) through either its exact direct hostname or a project-bound session pooler. A wrong project/region, transaction-mode port, missing credentials or malformed URL must refuse execution without printing secrets. This is **not active on main** until a reviewed merge and does **not** replace current GitHub Environment approvals, release windows, or migration ledger checks; PR #977 remains draft/HOLD.

## Proposed staging Job migration runner — PR #810 dependency

The proposed `.github/workflows/staging-job-handoff-migration.yml` installs a
manual preflight/apply path for the checksum-pinned Job handoff SQL from a
reviewed source SHA without merging feature code or changing production.
See [the operator plan](operations/staging-job-handoff-runner.md). This is
source-only infrastructure until reviewed/merged and separately approved for
staging execution; #810 acceptance remains open.


The main-only [staging migration workflow](../.github/workflows/deploy-staging-migrations.yml) now checks for a known collision between Prisma's invoice expand migration and pre-existing Supabase-side schema changes **before** applying pending migrations. A failure indicates required ledger/schema reconciliation, not permission to retry or mark migrations applied without verified DDL. After applying, it verifies the Prisma ledger against the build-time manifest with the shared manifest-vs-ledger comparison (`scripts/compare-migration-ledger.mjs`, strict mode). See [the deployment guide](DEPLOYMENT_GUIDE.md) and [the environment audit](research/github-environment-audit-2026-10-23.md).

The manual, staging-only [S052 identity provisioning workflow](../.github/workflows/provision-staging-s052-identities.yml) creates the synthetic S052 admin + inactive app rows (users + TEST Org memberships) for auth users that already exist in staging Auth. It never sets passwords and never reverts a founder flip; the foreign-tenant membership is provisioned only when a foreign owner email is passed at dispatch. Tables with intentionally zero RLS policies (Team & Time, ABC OAuth states) are recorded in [INTENTIONAL_ZERO_POLICY_TABLES.md](architecture/INTENTIONAL_ZERO_POLICY_TABLES.md) — do not add policies to them.



## Staging repair and acceptance-test entrypoint — 2026-10-27

For staging, read [the Preview deployment QA checklist](QA_PREVIEW_DEPLOYMENT_CHECKLIST.md), [deployment guide](DEPLOYMENT_GUIDE.md), [GitHub environment audit](research/github-environment-audit-2026-10-23.md), and [repository governance](REPOSITORY_GOVERNANCE.md) before changing any credentials or issuing a deployment. The recovery workflow `.github/workflows/repair-staging-supabase-auth.yml` is manual, **main-only** and requires the approved `staging` GitHub Environment; `scripts/staging-repair.mjs` pins the staging Vercel team, project, branch and expected commit. Workflow-only changes must update this documentation entrypoint together with governance and the engineering command center.

October 27 live reads found staging Supabase healthy, but a 15-migration gap relative to current `main`, three non-forced Team & Time RLS tables, mismatched older READY Preview builds and HTTP 403 when listing Vercel environment metadata. The ignored later builds were deliberate path-based skips, not evidence of an application build failure. **Do not certify newer staging code until environment isolation is proved, the schema is reconciled, matching builds are READY and authenticated journeys pass.** Never print or copy service-role keys or database URLs into issues, tests or documentation.

The single authoritative staging run is `.github/workflows/staging-orchestrator.yml`: on a push to `staging` (or a manual dispatch of the current staging head) it records one approved SHA, verifies the committed migration manifest matches the tracked Prisma migration folders, runs a read-only staging database preflight (including the shared manifest-vs-ledger comparison), waits for both Vercel Git deployments of that SHA to reach READY and for each staging alias to report the approved SHA from its own live identity endpoint, verifies deployed SHA via backend `/health` plus `/ready` and the frontend runtime identity, re-verifies the staging head, then captures canonical beta evidence through a reusable-workflow call and publishes one PASS/FAIL verdict naming the first failing dependency and its repair. It never applies migrations (the main-only `deploy-staging-migrations.yml` remains the only migration path) and never merges. The preflight itself performs reads only; the guarded full evidence phase invoked through beta-evidence may create records in the non-production smoke tenant. The staging branch itself is fast-forwarded from approved SHAs only; the diverged pre-2026-10-27 staging line is preserved at branch `archive/staging-20261005`.


Merge queue operations are documented in [testing/MERGE_QUEUE.md](testing/MERGE_QUEUE.md).
The opt-in action consumes `status:merge-queue` once, then GitHub validates the
synthetic group with the four existing required checks. The ruleset template
and repository variable are activation instructions, not evidence of live
enforcement. Apply mode requires a dedicated repository token to allow group CI;
its default workflow token remains read-only. Both required-check providers
include `merge_group`, and Docs consistency uses the group's immutable base SHA.

## PR Commander — autonomous PR coordination (live, armed)

The [staging proof and holds procedure](REPOSITORY_GOVERNANCE.md#pr-commander-staging-proof-and-holds) describes how to make a staging requirement visible to the merge evaluator and record the exact-head evidence.

The [PR Commander](PR_COMMANDER.md) (`.github/workflows/pr-commander.yml`,
merged as PR #964) sweeps every open pull request hourly at :17 UTC,
evaluates each against the unchanged merge bar (non-draft, four required
checks green, current branch, zero unresolved threads, no standing change
request, ADR-009 record where required), repairs what is deterministically
repairable, invokes the installed Codex app once per head for REPAIRABLE
PRs the deterministic tier could not fix (Phase 4 AI repair worker),
requests CodeRabbit re-review, and enables native auto-merge
only when every gate passes. It composes the existing
verify/merge-readiness/pr-maintenance/CodeQL-autofix pieces and rebuilds none
of them. It ships **dry-run by default**: `pull_request` runs can never act, and schedule runs can act only when BOTH repository variables are exactly `"true"` (`TRADEOS_PR_COMMANDER_WRITE_ENABLED` and `TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED`); with either variable absent or not exactly `"true"`, scheduled runs are read-only. Exact `"true"` is enforced by a case-sensitive shell check at the top of the "Apply verdicts" step, before any write — the job `if:` compares strings case-insensitively and cannot enforce it alone. Write action additionally requires the repository
variable `TRADEOS_PR_COMMANDER_WRITE_ENABLED` set to exactly `"true"` **and**
a manual dispatch with `mode=armed` (for dispatch runs) or both variables set (for schedule runs). The variable is set and the Commander
is armed; its first dry-run and armed runs verified from main on PR #953.
The ADR-009 gate detects the record from the PR body (snapshot carries
`body`; fixed 2026-11-23 after the snapshot never set the record flag and
every migration PR mis-evaluated as BLOCKED).
**Policy exception (founder, 2026-11-10; widened 2026-11-23, decision #18-A):** the armed `act` job holds
`actions: write`, scoped to dispatching `pr-maintenance.yml` for REPAIRABLE
behind-branch verdicts and `codeql-autofix.yml` on demand (at most once per Commander run, one repair attempt per head, REPAIRABLE PRs with a security reason only; recorded in the `Workflow security` policy script
and in `docs/REPOSITORY_GOVERNANCE.md`; end-to-end dispatch depends on
PR #965's numeric-input fix). Founder-only boundaries are unchanged: the
Commander never dismisses a blocking review, never undrafts a PR, never
applies migrations or staging-apply gates, never touches production, and
never changes a ruleset. Copilot Agent Merge is not available as a
delegation path (0 org seats, quota failures, disabled review ruleset —
verified 2026-11-10, re-verified 2026-11-11); the Commander delegates to deterministic repair,
the Codex AI repair worker (once per head, gated by the existing armed
variables — its repair push in this repo is UNCONFIRMED until the
end-to-end validation observes it), CodeQL Autofix, and CodeRabbit re-review. Setup, arming, dry-run
verification, and disable steps are in
[PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

S027's authenticated evidence workflow captures all nine Costbook routes at
1440/1024/768/390px using the existing Beta smoke identity. Required Preview,
deployment identity, test-tenant, mutation, and artifact controls are described
in [COSTBOOK_S027_READINESS.md](architecture/COSTBOOK_S027_READINESS.md).

S059's authenticated evidence workflow certifies the ADR-010 magic-link
customer portal the same way: staff issuance, single-use redemption, portal
reads, contract signing, and the negative security matrix (replay, revoked,
malformed, cross-customer, cross-tenant, unauthenticated, wrong-role, draft
exclusion) at 1440/1024/768/390px. Deployment identity is proven through the
Vercel API plus the API deployment's `/health` SHA and `/ready` data-plane
project ref — it deliberately does not reuse S027's Vercel env-inventory
assertion, which fails on current Preview/staging env metadata. Expired-token
and expired-session browser states (B6/E4) are attempted only when the
operator sets `attempt_expired_fixtures`: the capture script then provisions
already-expired fixture rows in-process against the verified staging
database (protected `staging` environment secret), presents them, and
deletes the rows in cleanup; raw values never transit workflow inputs.
Without that input they stay BLOCKED, with live-PostgreSQL expiry evidence
in `app/tests/s059.portal.integration.ts` as the substitute. The A4
wrong-role probe uses a provisioned active technician/viewer identity
(role verified before any mutation). See
[S059 certification evidence](architecture/S059_CERTIFICATION_EVIDENCE.md).
This tooling does not change product behavior or complete S059 until a full
exact-SHA non-production run passes with retained artifacts.

S068's authenticated evidence workflow certifies the change-order customer
workflow the same way: staff draft creation, priced line items, approve and
reject with attributable activity records, and the negative matrix
(re-approve, re-reject, draft edit after decision, wrong-role, cross-tenant,
unauthenticated, unknown ids) at 1440/1024/768/390px. Deployment identity is
proven through the Vercel API plus the API deployment's `/health` SHA and
`/ready` data-plane project ref. The wrong-role and cross-tenant probes are
BLOCKED until their fixtures are provisioned (owner: Billy); the substitute
is live-PostgreSQL decision/audit evidence in
`app/tests/s068.change-orders.integration.ts`. Customer portal approve/reject
is BLOCKED by design (ADR-010 limits customer-originated writes to signing
pending contracts) and is not attempted. See
[S068 certification evidence](architecture/S068_CERTIFICATION_EVIDENCE.md).
This tooling does not change product behavior or complete S068 until a full
exact-SHA non-production run passes with retained artifacts.

S069's authenticated evidence workflow certifies the closeout and warranty
workspace the same way: staff closeout creation after job completion, punch
create/assign/resolve/verify, warranty recording quoted from the signed
contract, mark-ready and handoff with attributable activity records, and the
negative matrix (mark-ready after handoff, handoff before ready, verify of
an open punch, resolve of a verified punch, second closeout, wrong-role,
cross-tenant, unauthenticated, unknown ids, portal document POST) at
1440/1024/768/390px. Deployment identity is proven through the Vercel API
plus the API deployment's `/health` SHA and `/ready` data-plane project ref.
The technician-session punch resolve and the wrong-role and cross-tenant
probes are BLOCKED until their fixtures are provisioned (owner: Billy); the
substitute is live-PostgreSQL carve-out and audit evidence in
`app/tests/rls.integration.ts` and `app/tests/s069.closeout.integration.ts`.
The customer portal handoff view is read-only by design and no portal
mutation is attempted. See
[S069 certification evidence](architecture/S069_CLOSEOUT_WARRANTY_EVIDENCE.md).
This tooling does not change product behavior or complete S069 until a full
exact-SHA non-production run passes with retained artifacts.

The general [Beta Evidence](testing/BETA_EVIDENCE.md) workflow retains the `canonical` scenario and provides opt-in `s053` authenticated Scope → Athena → reviewed Estimate Engine certification. S053 captures the Apply acknowledgement, verifies the reviewed target and saved-line values against the authenticated Estimate read and visible rows, hard-reloads the existing builder, and checks persistence. Its foreign Estimate ID can independently drive the authenticated detail GET denial probe; a nested browser probe additionally needs a foreign Project ID. This evidence tooling does not change product behavior or complete S053 until a full exact-SHA non-production run passes with retained artifacts.

This directory is the documentation entry point for implementation truth in TradeOS.

## Authoritative documents

Use these files first:

- `docs/ENGINEERING_COMMAND_CENTER.md` for the current engineering mission and verified priorities
- `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md` for the sole executable agent startup and completion flows
- `docs/agent-prompts/AUTONOMY_RECONCILIATION.md` for the mandatory scheduled/agent-driven preflight that deepens startup overlap inspection
- `docs/CURRENT_STATE.md` for verified implementation status
- `docs/SESSION_HANDOFF.md` for the latest completed-session context and next exact task
- `docs/PRODUCT_SCOPE.md` for product boundaries and non-goals
- `docs/ARCHITECTURE.md` for repository and tenancy architecture
- `docs/DOMAIN_MODEL.md` for canonical entity definitions and relationships
- `docs/API_REFERENCE.md` for route groups and request conventions
- `docs/RBAC_MATRIX.md` for canonical roles and permission expectations
- `docs/WORKFLOW_LIFECYCLES.md` for status vocabulary and transition rules
- `docs/ROADMAP.md` for future work only
- `docs/REPOSITORY_GOVERNANCE.md` for protected-branch policy, required checks, worktree lifecycle, PR templates, issue templates, label taxonomy, review-repair/auto-merge discipline, and manual PR-maintenance controls
- `docs/PR_COMMANDER.md` for the autonomous PR Commander operating documentation (dry-run by default, modes, verdicts, arming, founder boundaries) and `docs/PR_COMMANDER_CONFIGURATION.md` for its variable, dispatch, and disable instructions
- `docs/decisions/ADR-009-solo-maintainer-founder-merge-exception.md` for the current founder-authorized solo-maintainer merge-review exception and its non-waivable technical gates
- `docs/decisions/ADR-010-customer-magic-link-portal.md` for the approved customer-scoped public portal identity and contract-signing boundary
- `docs/DEPLOYMENT_GUIDE.md` for deployment environment variables, migration rollout, and approved production migration-history reconciliation procedures
- `docs/DOC_OWNERSHIP.yml` for required documentation updates by code path
- `docs/athena/README.md` for Athena platform doctrine, contracts, and the A1 kernel roadmap (implementation truth for the A1 kernel foundation itself still lives in `docs/CURRENT_STATE.md`); performance budgets are recorded in `docs/athena/12-testing/README.md` ("Performance budgets — athena:perf")
- `docs/athena/SECURITY_MODEL.md` for Athena trust boundaries, approval rules, and forbidden patterns

`docs/CI_ACCELERATION.md` is supporting operational documentation for the CI throughput/evidence workflows. It does not replace Repository Governance or the numbered-sprint protocol.

The manual `Release candidate authenticated smoke` workflow is the governed
S047 evidence path. It is restricted to explicitly selected Preview or Staging
deployments on the approved HTTPS `tradeos-costbook-web-*.vercel.app` host
pattern and a dedicated smoke tenant; it runs the owner authentication lifecycle
with the maintained Beta smoke credentials, then creates fresh owner/admin
browser state through the real login form using those credentials. Resource-backed customer/estimate/
proposal/contract/invoice/portal checks reuse that temporary session, while the
organization-matched technician is fresh-authenticated with its isolated field
password for Dispatch/Field
completion. No serialized cookie-jar secret is required. Screenshots are opt-in
only for an explicitly confirmed sanitized tenant, runtime state is removed
before artifact publication, and failed steps retain available machine-readable
reports. See [CI_ACCELERATION.md](CI_ACCELERATION.md) for the required secrets
and artifact boundary.

When that smoke reports `SUPABASE_URL is not configured`, use the guarded
`Repair staging Supabase auth configuration` workflow documented in
[DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md). It is restricted to the stable
`staging` backend and the TradeOS Staging Supabase URL; it is not a general
environment editor. The repair captures the current staging branch SHA,
redeploys by a verified Vercel deployment ID, and checks the replacement
immutable URL rather than a branch alias. Its retained artifact proves only
backend readiness and invalid Supabase token rejection after issuer initialization; authenticated browser
certification remains a separate gate.

Temporary production migration-history workflows are governed by `docs/REPOSITORY_GOVERNANCE.md` and must stay manual, approval-gated, and history-only. If the migration file being reconciled has not merged yet, the workflow may materialize only that exact file from the named pull-request ref and must verify its pinned checksum before any database write.

The `PR maintenance` workflow is also manual-only. It accepts an explicit open same-repository PR number targeting `main` and requests GitHub to rebase that branch onto current `main`; it must not bypass branch protection, required checks, review requirements, fork restrictions, or merge-conflict handling.

The Actions numeric input may be serialized as `961.0` (observed in [run 42915388112](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/42915388112)), so the validation step normalizes a positive whole-number identifier to canonical digits and shares that output with the rebase/report steps. Fractional or malformed inputs fail before `gh` access; this is a workflow parsing fix, not authorization to auto-run maintenance.

## Current versus archived

Current source-of-truth documents:

- live under `docs/` or `docs/modules/`
- use front matter with `status: current`
- may set `source_of_truth: true` when they are canonical

Historical or superseded documents:

- live under `docs/archive/`
- use front matter with `status: archived`
- are preserved for history only
- must not be used for implementation decisions

If a file is not in the authoritative list above, treat it as supporting material unless it explicitly says otherwise.

## Hierarchy

Global source-of-truth files define shared rules.

- `CURRENT_STATE.md` answers what exists now
- `ENGINEERING_COMMAND_CENTER.md` answers where engineering should start right now
- `SESSION_HANDOFF.md` answers what the last completed session did and what should happen next
- `PRODUCT_SCOPE.md` answers what TradeOS is and is not trying to do
- `ARCHITECTURE.md` answers how the system is structured
- `DOMAIN_MODEL.md` answers what entities mean
- `API_REFERENCE.md` answers how backend surfaces are organized
- `RBAC_MATRIX.md` answers who can do what
- `WORKFLOW_LIFECYCLES.md` answers how statuses move
- `ROADMAP.md` answers what is next
- `REPOSITORY_GOVERNANCE.md` answers how repository work must be isolated, verified, triaged, labeled, reviewed, and merged
- `DEPLOYMENT_GUIDE.md` answers how production deployment, migration rollout, and explicit migration-history reconciliation are operated

Module docs under `docs/modules/` inherit those shared rules and should not redefine them. Module docs should link back to the global file instead of copying role or lifecycle rules.

Decision records under `docs/decisions/` explain durable architectural choices.

`docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md` owns the canonical startup and
completion flows. Other files under `docs/agent-prompts/` are compatibility
links or lane-specific additions and do not define parallel general contracts.

## Documentation

**ABC Supply operator preview (2026-10-09):** The [read-only ABC Material preview workflow](../.github/workflows/preview-abc-supply-material.yml) accepts one verified tenant, owner/admin and supplier product key, uses the protected production Environment and restricted role, and prints a guarded preview only. It does **not** activate Materials or approve prices; see [ABC Supply live pricing pilot](operations/ABC_SUPPLY_LIVE_PRICING_PILOT.md).
 enforcement

Documentation changes are enforced in the same branch and pull request as relevant code changes.

Before opening or updating a PR, run the repository preflight:

```bash
npm run pr:preflight -- --base origin/main
```

The preflight computes changed paths using the same ownership machinery as `docs:check`, reports the exact required owner documents, fails fast before expensive verification when `--run` is used and required docs are missing, and prints the minimum relevant local app/web verification lanes. `npm run pr:preflight:run -- --base origin/main` runs that scoped local plan after documentation ownership is satisfied. This is a contributor-speed tool; required GitHub checks remain authoritative.

The repository verification workflow runs backend typechecking, unit tests,
Athena contract/smoke/perf checks, Prisma schema validation, production-dependency
security auditing, build verification, live integration/migration rehearsal,
and tracked-source cleanliness checks. The frontend gate runs production-
dependency auditing, framework-free unit tests, lint, build, and the same
tracked-source cleanliness check. On pull requests, these required job names
always report, but expensive app/integration setup is skipped when the diff has
no `app/**` or `packages/knowledge-engine/**` changes, and expensive web setup
is skipped when the diff has no `web/**` changes. Pushes to `main` still run
all lanes. This keeps branch-protection semantics stable while avoiding
unrelated installs/tests/builds on single-lane PRs.

The expensive App and Web verification work is additionally split into independent child jobs so typecheck/lint, unit tests, Athena checks, dependency audit/build, and database integration can execute concurrently. Summary jobs preserve the exact required branch-protection check names. A `Costbook provenance audit` child job (2026-09-10) runs the root-level `npm run costbook:audit-provenance` deterministic validator against the canonical Knowledge Engine export whenever `app/**` or `packages/knowledge-engine/**` changes; it fails the `App lint, unit tests, and build` summary only on structural defects (duplicate IDs, missing identity fields, non-numeric costs, dangling assembly references), never on missing-provenance/source/confidence warnings. The migration-safety workflow also runs the schema-drift guard (`app/scripts/schema-drift-guard.cjs`, audit finding 17): known Prisma/migration drift is frozen in `app/prisma/schema-drift-baseline.json` and CI fails if `prisma migrate diff` against a migrated database proposes dropping any table/index/column beyond that baseline. Supplemental sprint-governance, migration-safety, branch-currency, merge-readiness, browser-evidence, live-doc-reconciliation, nightly-regression, and workflow-health workflows shorten feedback and evidence loops without becoming new merge authority merely by existing; see `docs/CI_ACCELERATION.md`.

`Docs consistency` also validates that the PR body contains every required default-template section and a real non-placeholder Summary before installing the docs checker dependencies. It then runs the focused PR-preflight tests, autonomy-reconciliation tests, and documentation ownership validation. This converts missing PR-template sections and missing owner docs into early, deterministic failures rather than late review churn.

The dedicated dependency-review workflow is a pull-request security gate with read-only repository contents access. It fails when a PR introduces a dependency with a known high or critical vulnerability. This is additive to the existing package-manager production dependency audits and does not replace the normal repository verification workflow. The gate uses `actions/dependency-review-action@v5`; its internal Node 24 action runtime is CI implementation detail and does not change TradeOS workload runtime versions. PR #1056 refreshes the gate from v5.0.0 to v5.0.1 (SHA-pinned to `bbc44d14a204704ccc493733616cd1e93a0321ec`); the `fail-on-severity: high` threshold and read-only repository contents access are unchanged.

The workflow implementation uses supported major versions of `actions/checkout` and `actions/setup-node`. As of 2026-08-18, checkout call sites are maintained on the v7.0.1 patch release; this action-runtime maintenance does not change the explicit Node versions used for TradeOS workload testing or deployment.

PR #308 updates the existing artifact publication steps in `.github/workflows/rc-smoke.yml` and `.github/workflows/s027-browser-evidence.yml` from `actions/upload-artifact@v6` to `@v7`. The workflows retain their existing artifact names and directory paths and do not opt into v7 direct-upload mode (`archive: false`); this is GitHub Actions runtime maintenance only and does not change workflow permissions, secrets, triggers, explicit TradeOS Node workload versions, auth/RLS, schema, or product behavior.

PR #1007 moves every `actions/upload-artifact` call site from v7.0.1 to v7.0.2 (SHA-pinned sites to `cf430e030ddbb5b0abf93d22962f4752f3646cd9`, tag-form sites to `@v7.0.2`). The workflows retain their existing artifact names and directory paths and do not opt into v7 direct-upload mode (`archive: false`); this is GitHub Actions runtime maintenance only and does not change workflow permissions, secrets, triggers, explicit TradeOS Node workload versions, auth/RLS, schema, or product behavior.

Changes under `.github/workflows/**` and `.github/actions/**` additionally trigger `workflow-security.yml`. Workflow YAML is inspected directly; for a change anywhere under a local action directory, the gate resolves and inspects that changed file's enclosing `action.yml` or `action.yaml` manifest and fails closed if no manifest exists. It runs pinned `actionlint` directly on the hosted runner and rejects the repository's default-prohibited workflow patterns. This remains supplemental CI unless live branch protection is separately configured to require the check.

The `repair-rc-beta-vercel.yml` workflow is a manual, confirmation-gated Preview-only repair path for the current RC beta Vercel wiring. It changes only branch-scoped Preview variables and redeploys the current RC frontend/backend pair; it does not touch Production, rotate `RESEND_API_KEY`, or establish email-delivery evidence.

The `repair-staging-supabase-auth.yml` workflow is the narrower staging issuer repair. It requires `REPAIR_STAGING_AUTH`, updates only the `staging` branch's Preview-scoped public `SUPABASE_URL`, captures the staging SHA and redeploys a matching READY Preview by verified ID, or creates a fresh fixed-branch Preview when none exists. It requires matching runtime SHA, database/schema readiness, and invalid Supabase token rejection after issuer initialization on the replacement immutable hostname before the authenticated RC smoke can resume.



The `beta-evidence.yml` workflow is the operator-triggered non-production release-evidence lane. Its default `canonical` scenario remains unchanged; opt-in `s052` certifies the existing Customer → ServiceAddress → Project vertical with exact-SHA correlation, dedicated synthetic admin/inactive identities, responsive owner/admin artifacts, and foreign Customer/Project denial, while opt-in `s053` certifies review-first Athena estimate behavior, opt-in `s056` certifies project-to-job scheduling/dispatch with a dedicated synthetic technician and foreign-job fixture, opt-in `s057` certifies mobile field execution (assigned-only visibility, lifecycle, notes, retry safety, audit, role separation) reusing the S056 fixtures, opt-in `s061` certifies the Today page structure, opt-in `s062` certifies Universal Create continuity, opt-in `s063` certifies the CRM proposal pipeline, opt-in `s066` certifies the mobile job action workspace, opt-in `s067` certifies scheduling/Site Visit continuity, opt-in `s060` certifies the Today command board against live Job/task/estimate/proposal/invoice sources (baseline-relative counts, canonical destinations, mutation refresh, technician presentation, foreign-job denial; independent-failure and stale-proposal-positive legs recorded as exact gaps), opt-in `s064` certifies the embedded assembly picker, opt-in `s065` certifies project planning and quantity takeoff (server-recomputed quantities, revision immutability, reviewed Estimate Engine apply with provenance, technician/portal/foreign denial), opt-in `s076` certifies SLO/error-budget instrumentation on staging (exact `/ready` `slo` registry/dependency/threshold contract, leakage-negative summary, authenticated/unauthenticated journey probes; signal emission and threshold evaluation recorded as not HTTP-observable), opt-in `s077` certifies retry/dead-letter operator controls on staging (redacted inspect, seeded invite/portal email legs, reset invisibility, technician/foreign denial, operations page at four widths; audit/flag-off/unseedable legs recorded as exact gaps), opt-in `s081` certifies the persisted organization pricing policy on staging (create/activate, one-active invariant, suggestion-source switch, explicit apply with snapshot, no-auto-apply immutability, rollback-as-new-version, effective-date resolution, technician/foreign/unauthenticated denial, audit presence; legacy-switch/finalized/restore legs recorded as exact gaps when unobservable), opt-in `s094` certifies critical workflow performance budgets on staging (exact `/ready` `slo.performanceBudgets` registry with p50/p95 budgets, sample floors, and regression owners; authenticated journey, Costbook cold/warm/concurrent, and rendered Today loading sampling against the synthetic TEST Org; below-floor verdicts are `no_data`, never a pass, and instance cold start is recorded as an exact gap), opt-in `s054` certifies proposal/customer acceptance (finalization, cent-exact transfer, portal accept/decline, terminal fail-closed, audit, contractor refresh) with a foreign Proposal fixture, opt-in `s102` certifies deposit + payment-schedule terms on staging (negative-schedule refusal with no partial write, cent-exact percent/fixed/remainder authoring, frozen send/acceptance billing plan, deposit-due and fixed-date read-time visibility, portal rounded whole dollars, milestone bill/partial/paid transitions, accepted-terms immutability, contract snapshot exactness, technician/foreign/portal/unauthenticated denial; payment-splitting, fixed-date cron, contract-PDF schedule section, and direct-RLS-probe legs recorded as exact gaps), opt-in `s097` certifies the customer portal end-to-end in one isolated staging run (issuance contract and 7-day expiry, browser redemption, session scope, proposal accept/decline decisions, contract signature, invoice view/payment handoff with PDF and 1440/390 page capture, replay and revoke-before/after-redemption denial, technician/unauthenticated denial, cross-tenant denial against run-seeded foreign proposal/contract/invoice; delivery-dispatch and expiry-passage legs recorded as exact gaps), opt-in `s054` certifies proposal/customer acceptance (finalization, cent-exact transfer, portal accept/decline, terminal fail-closed, audit, contractor refresh) with a foreign Proposal fixture, opt-in `s058` certifies the invoice/payment vertical (readiness, issue, partial/full payment, derived overdue, voiding, terminal/overpayment refusal, staff/customer presentation) with a run-created foreign Invoice fixture, and opt-in `s055` certifies the contract signature vertical (creation refusals, cent-exact freeze, portal signature with attribution, terminal/concurrent refusal, audit, signed/voided PDF truth, ADR-007 no-overclaim copy; no customer decline or contract expiry claimed) with a run-created foreign Contract fixture. Scenario-specific credentials remain GitHub secrets, missing fixtures fail closed during preflight/full execution, and no scenario authorizes Production mutations or weakened tenant/auth controls. See `docs/testing/BETA_EVIDENCE.md`.

The `preview-smoke-check.yml` workflow is a diagnostic, non-required gate — see `docs/REPOSITORY_GOVERNANCE.md`'s "Preview smoke check workflow" section for its two triggers and known limitation.

The `s036-index-evidence.yml` workflow is the disposable PostgreSQL evidence
lane for S036. It applies the tracked migration inside an isolated synthetic
schema, captures redacted plan and write-cost observations, rehearses index
rollback, and retains the generated artifact for review. It never uses
production credentials or data and does not establish production rollout or
merge authority.

The enforcement flow is:

1. `scripts/pr-body-check.mjs` validates the required PR-description structure on pull-request events.
2. `scripts/__tests__/pr-{body-check,preflight}.test.mjs` pin the fast PR metadata/preflight contracts.
3. `scripts/__tests__/reconcile-task.test.mjs` verifies the autonomous-work classification and evidence-report contract.
4. `scripts/docs-check.mjs` determines the changed files against the PR base.
5. `docs/DOC_OWNERSHIP.yml` maps changed code paths to required docs.
6. The checker fails if the required docs are not also changed.

Run locally with:

```bash
npm run pr:preflight -- --base origin/main
npm run pr:test
npm run prisma:pin-check
npm run docs:check -- --base origin/main
```

Run tests for the docs checker with:

```bash
npm run docs:test
```

Run the autonomous-work reconciliation helper and its focused tests with:

```bash
npm run autonomy:reconcile -- --task "describe the requested outcome"
npm run autonomy:test
```

The helper requires authenticated `gh` access for live PR evidence. Its
classification is a gate and evidence summary, not permission to skip review
of surfaced branches, pull requests, commits, or overlapping file paths.

## `DOC_OWNERSHIP.yml` format

The file contains `rules`, optional `exemptions`, and optional `versionOnlyExemptions`.

Each rule supports:

- `paths`: one or more exact paths or glob patterns
- `requires`: one or more documentation files that must change with matching code
- `explanation`: optional human-readable context

Each exemption supports:

- `paths`: one or more exact paths or glob patterns
- `reason`: required explanation for why doc updates are not required

Each version-only exemption supports the same `paths` and `reason` fields. It suppresses a rule for a covered file only when that file's diff changes nothing but `uses:` version pins (same action, version differs); detection keys on diff content, not on the PR author.

Rules are additive. If multiple rules match the same code changes, the checker requires the union of all referenced docs.

Exemptions suppress a rule only when every changed file that triggers the rule is covered by an exemption path; a rule still fires if any triggering file is not exempt, so an exemption can never silently waive a requirement for a change that also touches non-exempt paths. Suppressed rules are listed in the `docs:check` report. The same every-triggering-file invariant applies to version-only exemptions, and version-only files are listed in the report too. Version-only Dependabot bumps to `.github/workflows/**` are exempt from the owning-doc requirement (Dec 7, 2026 founder decision, option (a)); any behavior-changing workflow edit still requires the owning docs.

Ownership rule change (2026-11-21): routine corrections to `docs/SPRINT_BACKLOG.md` or `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md` no longer require `docs/TRADEOS_BIBLE.md` to change alongside them — the Bible is a trigger for the rule, not a requirement. A Bible edit still requires the backlog, Command Center, and handoff to be updated alongside it. The Bible remains the top of the authority hierarchy in `AGENTS.md`; this change only stops forcing a Bible touch on every planning-doc correction.

Rename handling:

- code-path ownership checks apply to both the old and new path for renamed files
- ordinary edits to living docs do not automatically require `docs/README.md`
- `docs/README.md` is reserved for documentation-governance, hierarchy, ownership-rule, checker, PR-template, and docs-workflow changes — enforced mechanically: any change to `docs/DOC_OWNERSHIP.yml` requires `docs/README.md` and `docs/REPOSITORY_GOVERNANCE.md` to also change in the same PR
- controller and middleware files should be listed when they own module-specific validation, permission, throttling, or security behavior; for example, AI estimator controller and rate-limit changes are owned by the AI Estimate Assist documentation set
- package-level data corpora are listed when their content feeds a documented runtime consumer; for example, `packages/knowledge-engine/**` runtime, vendored-content, and canonical-path cleanup changes are owned by `packages/knowledge-engine/README.md`, which is the package's own canonical entry point rather than a `docs/modules/*.md` file

## Dependabot patch auto-merge

The optional `.github/workflows/dependabot-patch-automerge.yml` workflow may enable GitHub auto-merge only for same-repository Dependabot pull requests targeting `main` when Dependabot metadata classifies the update as `version-update:semver-patch`. It never directly merges a PR, does not cover minor or major updates, and does not bypass required checks, branch freshness, or review-thread requirements. The workflow now runs from the normal `pull_request` event and uses the immutable `dependabot/fetch-metadata` v3.1.0 commit; the action's Node 24 runtime is confined to GitHub Actions and does not alter TradeOS application runtime policy.

### Nightly repository health

`.github/workflows/nightly-repository-health.yml` provides a scheduled and manually dispatchable diagnostic signal for dependency, Prisma, build, Athena-contract, tracked-source, and workflow-file drift. It is not a branch-protection requirement and does not deploy or mutate production data.

## Source-of-truth files

S041 is DONE through implementation PR #351 and completion evidence in `architecture/S041_COMPLETION_EVIDENCE.md`; its readiness contract and RLS inventory remain recorded in `architecture/S041_RLS_POLICY_COVERAGE_PLAN.md` and `architecture/S041_RLS_POLICY_COVERAGE_INVENTORY.md`. Keep S027 browser evidence independent and do not begin S042.

- [testing/BETA_EVIDENCE.md](testing/BETA_EVIDENCE.md)
- [CURRENT_STATE.md](CURRENT_STATE.md)
- [ENGINEERING_COMMAND_CENTER.md](ENGINEERING_COMMAND_CENTER.md)
- [SESSION_HANDOFF.md](SESSION_HANDOFF.md)
- [PRODUCT_SCOPE.md](PRODUCT_SCOPE.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [DOMAIN_MODEL.md](DOMAIN_MODEL.md)
- [API_REFERENCE.md](API_REFERENCE.md)
- [RBAC_MATRIX.md](RBAC_MATRIX.md)
- [WORKFLOW_LIFECYCLES.md](WORKFLOW_LIFECYCLES.md)
- [ROADMAP.md](ROADMAP.md)
- [SPRINT_BACKLOG.md](SPRINT_BACKLOG.md)
- [REPOSITORY_GOVERNANCE.md](REPOSITORY_GOVERNANCE.md)
- [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)
- [DOC_OWNERSHIP.yml](DOC_OWNERSHIP.yml)
- [CI_ACCELERATION.md](CI_ACCELERATION.md)
- [modules/](modules/)
- [decisions/](decisions/)
- [agent-prompts/](agent-prompts/)
- [archive/](archive/)

Athena production-readiness changes that touch approvals, audit persistence,
permission context, or provider scope should update both the Athena-specific
docs and whichever shared platform docs describe tenancy, RBAC, or runtime
architecture.


### Automated maintenance

The repository's CodeQL and frontend code-quality autofix workflows are governed maintenance lanes. They create isolated pull requests, preserve required checks and branch protection, and require review before generated changes land. See the workflow files and [REPOSITORY_GOVERNANCE.md](REPOSITORY_GOVERNANCE.md) for the safety boundary.

### GitHub Actions runtime maintenance

The 2026-10-13 `actions/setup-node` v7.1.0 refresh updates the Node-bootstrap action across 18 existing workflow files. Workflows that already used immutable action SHAs now reference `949feb2413d6458794dcd2491c4babbbce0c15c1`; three existing version-tagged invocations use `v7.1.0`. Node workload versions remain set independently by each job (`20` or `24`). This is an action maintenance change, not a change to CI authority, runtime deployment, environment approval, or secret handling.

The 2026-12-07 `actions/setup-node` v7.2.0 refresh (PR #1341) updates the Node-bootstrap action across 34 workflow files. Workflows that already used immutable action SHAs now reference `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`; three existing version-tagged invocations use `v7.2.0`. Node workload versions remain set independently by each job (`20` or `24`). This is an action maintenance change, not a change to CI authority, runtime deployment, environment approval, or secret handling.

`.github/workflows/codeql-autofix.yml` pins `actions/github-script` v9.0.0 by immutable commit SHA. Its script uses only the injected `github`, `context`, and `core` objects; it does not use CommonJS `require('@actions/github')` or redeclare the v9-injected `getOctokit` parameter. This is CI-runtime maintenance only and does not change TradeOS workload runtimes, workflow permissions, product behavior, auth/RLS, schema, or billing semantics.

### Sprint governance base scope

The Sprint governance workflow treats `main` as authoritative for READY/PLANNED and DONE transition-diff checks. Pull requests targeting non-main branches still run sprint-state, documentation, PR-preflight, and ownership validation; transition-specific diff classification is skipped so branch synchronization is not mistaken for a new readiness/completion promotion.



### Playwright agent Chromium evidence

The manual `.github/workflows/playwright-agent-evidence.yml` lane installs
Chromium on a GitHub-hosted runner and executes the root Playwright suite
against an approved sanitized non-production TradeOS target. It defaults to a
bounded authenticated smoke using the existing Beta smoke identity: fresh
runtime storage state is created outside the repository, the expected smoke
organization is verified, and read-only checks cover **Today**, **Customers**,
**Projects**, **Estimates**, **Proposals**, **Contracts**, and **Invoices**.
Optional inputs (`estimate_stage_path`, `spec_file`, `use_test_org`) let a
dispatch target a single estimate spec against a seeded draft route using the
TEST Org staging test account (`TEST_STAGING_EMAIL`/`TEST_STAGING_PASSWORD`)
instead of the Beta smoke identity. `use_test_org` selects the TEST Org
credentials only when `authenticated_smoke` is enabled; with authentication
disabled no TEST Org session is created. When `use_test_org` is enabled,
operators must set `smoke_tenant_label` to the TEST Org's Settings company
name when it differs from TradeOS Beta Smoke, so tenant verification passes
before the spec runs.
When sanitized records exist, the suite follows their real hrefs to Customer,
Project, Estimate, Proposal, Contract, and Invoice detail surfaces; otherwise
it requires truthful empty states. Authenticated trace capture is disabled and
the runtime session file is removed before artifact publication. Browser
reports remain diagnostic and do not replace Beta Evidence's exact-head,
tenant-isolation, financial-integrity, or mutating lifecycle certification
contract.

## Costbook 47802 supplier evidence seed

The seed runtime uses only a restricted application-role database connection. It first reads the explicit production `DATABASE_URL`; if absent, it derives that connection from the existing `DATABASE_ADMIN_URL`, `APP_DB_ROLE_PASSWORD`, and optional `APP_DB_ROLE_NAME` (`tradeos_app` by default), replacing the administrative identity before the application runs. For Supabase session-pooler URLs, the database username retains the existing `.<project-ref>` suffix (for example, `tradeos_app.<project-ref>`); direct PostgreSQL URLs use the plain role. Missing role credentials, invalid URLs or role names, and reuse of the administrator identity fail closed. Administrative credentials are never used by the seed runner and secret values are never logged.

The manual `Seed 47802 Costbook supplier evidence` workflow (`.github/workflows/seed-costbook-supplier-prices-47802.yml`) is the governed operator path for importing the checked-in 3,188-row Terre Haute supplier corpus into the existing tenant-scoped `Supplier`, `SupplierProduct`, and `SupplierPriceObservation` boundaries. It is production-environment gated, confirmation-gated, serialized, and replay-idempotent. The workflow does not promote observations into `Material.unitCost`, reprice Estimates, or treat source workbook canonical keys as authoritative TradeOS identity.


### Assembly Catalog exact-SHA two-role browser evidence

The manual `.github/workflows/assembly-catalog-browser-evidence.yml` lane
checks the released Assembly Catalog facets at 1440px and 390px with distinct,
real owner/admin and read-only smoke users in one sanitized Preview tenant.
It requires exact deployed Vercel SHA and branch-scoped non-production Supabase
attestation, verifies Costbook membership through a read-only workspace GET,
removes both runner-temp sessions, and credential-scans screenshots and reports
before artifact publication. No live browser capture or release certification
is implied by adding the workflow; see `docs/testing/PLAYWRIGHT_AGENTS.md`.
### ABC Supply link-only Material backfill

The protected `.github/workflows/backfill-abc-materials.yml` operator workflow now supports a confirmation-gated, production-environment, restricted-role **link-only** backfill with dry-run enabled by default. The runner processes at most 25 supplier products per tenant-scoped database session, advances by product ID, and links only a unique eligible ABC supplier SKU to an existing active Material with the same supplier, SKU, and purchase unit. It creates no Materials and changes no Material prices; new Materials still require separately reviewed, owner-approved single-product activation. This workflow has not been production-executed or proven by live ABC sandbox pricing.


## Required app build memory

The Verify repository workflow runs the app build, the app typecheck step, and the integration-test step with a 4 GiB Node heap limit. Changes to the workflow exercise both app and web jobs. The required integration and dependency audit checks still run.

## Required integration context execution — 2026-10-13

`Verify repository` runs the actual `App integration tests` job for every pull request, merge-group and main push after scope detection. The prior backend-path condition skipped this branch-protection-required context on frontend-only PRs such as #731/#732. The required integration/migration rehearsal now executes regardless of App/Web scope; other non-required backend jobs retain path scoping. No synthetic success context, branch-protection change, credential change or production database access is introduced. Existing psql provisioning and the disposable-database test runner remain unchanged. Hosted execution is required before claiming integration PASS. Rollback is restoring the job condition, which also restores the known skipped-context gap.


**ABC sandbox workflow startup (2026-10-15):** The pre-checkout confirmation step must use workspace-root `working-directory: .`, while post-checkout tests and the read-only Product API probe use `app`. GitHub run #38797027952 failed on a missing pre-checkout directory before reaching ABC; a green PR validation does not replace an owner-triggered real sandbox verification.

**ABC Supply Product API live proof (issue #735):** The manual [ABC sandbox catalog evidence runbook](operations/ABC_SUPPLY_CATALOG_SANDBOX_EVIDENCE.md) explains how to obtain real `product.read` catalog-pagination evidence without storing supplier content, retrieving customer-specific prices, or claiming full import. The associated workflow is disabled until deliberately dispatched from `main` with authorized sandbox credentials. Its Phase 0 mode (`phase0 = true`) samples three 1000-item pages plus one hierarchy page and reports totals, page latency p50/p95, and a field census — counts only, still zero stored rows. Phase 0 uses a 120 s per-request timeout (2 attempts, 20-minute job cap) because the first live run failed on the 12 s interactive timeout; failures now report a distinct code. The hierarchy census records shape deviations as findings instead of failing, after the second live run failed on real sandbox levels that do not all carry `code`/`label`; the hierarchy page is read through the probe-only `listHierarchyRaw`. The step summary is also echoed to the job log, since the summary markdown is only readable in the authenticated web UI. Phase 2 adds the actual import: the manual [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md) and `abc-sandbox-catalog-import.yml` workflow (confirmation `IMPORT_ABC_SANDBOX_CATALOG`) run `run-abc-catalog-import.ts` — dry-run first, then a bounded write with in-job resume (`resume_to_completion`), and the full import with an optional second identical run that must be 0 adds / 0 updates — against a disposable Postgres in the runner, never prices, never `SupplierProduct`/`Material` rows. A cross-dispatch resume by run id needs a persistent database, so it cannot run against this workflow's disposable DB. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. The evidence workflow also has a tail probe (`tail_pages`, e.g. `257,258,259`) that re-reads explicit catalog pages in isolation through the importer's own read path (`listRaw`, `familyItems: false`) and reports per-page counts, uniqueness, and status split — counts only — to diagnose the final-page shortfall two full imports hit (page 259 returning 491 items against totals 258,494/259). That shortfall is now accepted as documented provider drift (founder decision 2026-11-30, #735): the importer tolerates a final-page shortfall of up to 3 items, records it as `providerDriftItems` on the run report, and the workflow reconciliation accepts it; anything larger still fails the run. A staging-DB run is blocked on credential placement: no single GitHub environment holds both the ABC credentials (`abc-sandbox`) and a staging database URL (`staging`). The placement is now decided — the Layerbase writer URL goes into `abc-sandbox` as `ABC_CATALOG_WRITE_DATABASE_URL` — and the persistent workflow `abc-layerbase-staging-import.yml` is written for it (preflight TLS verify-full + bootstrap guard checks + live headroom gate against the 5 GiB Layerbase cap, dry-run asserting stored counts unchanged, bounded write, cross-dispatch resume from the saved checkpoint in a separate job, full import reconciled within the documented 3-item drift, second run 0 adds / 0 updates), and the bootstrap is applied and verified with the writer secret now placed (Dec 5, 2026); two dry runs failed at the TLS preflight with the real `psql` error hidden, so the preflight now prints that error on failure (PR #1319) — a branch dispatch skips all jobs by design (main-only gate), so the diagnostic is proven by a dry run on `main` after merge; the first such dry run (47523669380) showed the failure is a missing root CA file (`sslmode=verify-full` needs `~/.postgresql/root.crt`, which the runner lacks), fixed by pointing libpq at the system trusted roots (`sslrootcert=system`) with full verification kept; the next dry run (47525197455) then failed on the TLS guard itself — there is no `ssl_is_used` function in PostgreSQL — so the guard read the stock `pg_stat_ssl` view for the current backend (`pg_backend_pid()`); that proved wrong behind the pooled writer host — dry run 47532309899 connected under `sslmode=verify-full` yet the view reported the pooler-to-server leg as non-TLS — so the guard now proves TLS client-side with psql `\conninfo`, matching the psql 18 table row `SSL Connection|true` (the runner installs psql 18, which rewrote `\conninfo` as a table — the first dry run on that guard, 47535641518, failed closed because the guard grepped for the psql <=17 sentence `SSL connection (protocol: ...)`; the failure branch now prints the conninfo output), and the next dry run (47540474816) passed the TLS guard but failed at the headroom step — the headroom and stored-counts steps built their psql URL without `sslrootcert=system` (#1320 had pointed only the TLS step at the system roots), so `sslmode=verify-full` failed with a missing root-certificate file; the append now applies to every psql URL construction in the workflow; see the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md). The hierarchy seed checkpoints per page (`hierarchy_checkpoint_page` + pinned totals), so a mid-seed stall (run 49282504286, page 161/183) resumes at the next seed page under the drift guard instead of re-seeding from page 1; the persistent workflow's preflight fails closed until the checkpoint columns are applied to the Layerbase database via `app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql`.

**ABC catalog maintenance / staleness (issue #735, 2026-12-24):** the first full import into the persistent Layerbase staging database completed 2026-12-14 (262,865 items, zero drift). No delta sync and no schedule exist yet — every `abc-*.yml` workflow is `workflow_dispatch`-only — so the catalog is ~10 days stale as of 2026-12-24. ABC's delta window (`sinceLastModifiedDateTime`) reaches back at most 7 days, so the next refresh must be a full reconciliation through `abc-layerbase-staging-import.yml` before any delta can maintain it; see "Staleness and the 7-day delta window" in the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md) for how to check the last successful sync, the tombstone semantics for `Inactive` items, and the never-purge rule. `.github/workflows/abc-layerbase-delta-sync.yml` drafts the daily delta leg fail-closed: schedule present, job skipped unless `TRADEOS_ABC_CATALOG_DELTA_SYNC_ENABLED` is exactly `true`, exact confirmation on manual dispatch, refusal without a delta importer or outside the 7-day window, and a not-implemented final step — enabling it before the importer lands produces red runs and zero writes. ABC production (#719) is untouched.

The staging database uses its own manually dispatched Prisma migration workflow at `.github/workflows/deploy-staging-migrations.yml`. It runs only from `main`, targets the verified TradeOS Staging project ref, and calls the repository's `app/scripts/deploy-migrations.sh` so Prisma history and restricted-role grants stay aligned. Configure `STAGING_DATABASE_ADMIN_URL` and `STAGING_APP_DB_ROLE_PASSWORD` as secrets in the GitHub `staging` Environment; never reuse Production secrets. The workflow verifies the database host, invoice backfill precondition, and final Prisma ledger.

Deploy workflow pooler support — 2026-10-29: `.github/workflows/deploy-staging-migrations.yml` now accepts the staging Supabase Transaction pooler host (`aws-0-us-east-2.pooler.supabase.com`) in addition to the direct host, with the same project-ref-suffixed username requirement the reconcile workflow uses, because GitHub runners cannot reach the direct host over IPv6. For `prisma migrate deploy` the workflow converts a verified Transaction-pooler URL to session mode (port 5432, pgbouncer param stripped); the psql checks keep the secret as-is. Staging ledger stood at 47 applied of 61 tracked after the 2026-10-29 invoice-expand reconciliation (47 applied, 0 unfinished, legacy columns intact, proven by the reconcile workflow's final check); the remaining 14 migrations still require the writer-retirement attestation before the contract migration runs.


## Staging Preview isolation attestation

For the existing TradeOS API/web Vercel projects, use `.github/workflows/attest-staging-preview.yml` after approved merge to check branch-scoped `staging` Preview bindings. This workflow is manually dispatched from `main`, requires GitHub Environment `staging` approval, and reads values only inside Vercel's `env run` subprocess. It prints field names on failure, never credentials, and does not deploy or change settings. See `docs/QA_PREVIEW_DEPLOYMENT_CHECKLIST.md` for the remaining database-migration, privileged-key, exact-SHA and authenticated acceptance requirements.

## Isolated frontend component browser verification

The existing Verify repository Web unit-test job also installs the pinned
root Playwright runner and Chromium, then runs `playwright.components.config.ts`.
This suite uses synthetic transport and no credentials, backend, or database.
It checks mapping keyboard behavior and Custom Item responsive controls,
keyboard order and recovery through production components. Synthetic failure
screenshots/test diagnostics are retained for seven days. Browser failures
fail the existing Web test gate; no new permission or protected-check bypass
is introduced. These results do not certify authenticated application workflows.

Web scope includes component tests/configuration, root runner manifests and the verification workflow itself, so harness-only edits cannot skip this gate. A real temporary-Git regression test covers those paths and unrelated App/docs changes.

### Dependabot PR-body validation (2026-10-28)

The required Docs consistency workflow still executes for Dependabot PRs; only the ten-section human-authored PR body validation step is bypassed for PRs **authored** by `dependabot[bot]`. All documentation ownership, unit, and consistency checks remain active. See `docs/REPOSITORY_GOVERNANCE.md`.

### Protected staging invoice-expand history reconciliation (2026-10-28)

The manual, reviewer-gated `.github/workflows/reconcile-staging-invoice-expand.yml` is separate from the normal deploy workflow. It checks the independently executed Supabase invoice expansion against the repository's exact executable Prisma SQL, schema, trigger, four monetary columns and nondivergent invoice rows. Only after a main-branch, staging-Environment approval and typed confirmation does it record that **one already-executed** migration in Prisma. It does not execute schema migrations or drop legacy invoice columns. The remaining staging migration backlog is blocked until issue #811's old-writer retirement evidence and separately reviewed deploy. The Prisma history write uses the direct connection or the matching staging session pooler (port 5432); a staging Transaction-pooler secret (port 6543) is normalized to session mode first.

The ordinary protected staging migration workflow also fails closed before the invoice contract/drop-legacy migration unless the exact main commit has an independently reviewed `STAGING_INVOICE_WRITERS_RETIRED_SHA` Environment variable and the dispatch supplies `APPROVE_INVOICE_CONTRACT`. The two workflows share one non-cancelling staging migration concurrency group.

### P0 staging beta-evidence smoke identity (2026-10-30)

The [staging orchestrator](../.github/workflows/staging-orchestrator.yml) now passes a verified synthetic smoke organization UUID into [Beta Evidence](../.github/workflows/beta-evidence.yml). Authenticated evidence validates the backend Settings `orgId` (or the exact backend Settings name when no canonical UUID is supplied), rather than treating rendered branding as tenant proof. This is a fail-closed verification repair; staging four-width acceptance remains pending a successful hosted run.

### Team & Time schema and FORCE RLS source — 2026-10-30

Before FORCE, `20261030004500_team_time_foundation` and `20261030005500_team_time_integrity` restore the staging-origin table/constraint definitions into the tracked Prisma rollout. `20261030010000_force_team_time_rls` fails closed on missing tables, and does not grant direct table access. `supabase/functions/team-time/index.ts` is a v6-derived source-controlled candidate with complete bounded shift pagination, not a staging or production deployment; `app/tests/team-time-edge-auth.test.ts` tests actual function authorization with fake privileged transport. Important: service-role requests bypass RLS despite FORCE, and enforce tenancy only through verified service checks. Protected staging migration and browser acceptance are pending.

## Protected staging Job Expenses migration workflow — Issue #885

For the live staging migration inventory, checksums, required approvals, commands, postflight checks, and recovery procedure, see [Protected staging Expense migrations](operations/staging-expenses-migrations.md). The manually dispatched main-only `.github/workflows/staging-expenses-migration.yml` uses `scripts/staging-expenses-migration.mjs` and its regression tests to reconcile the already-applied PR #810 Job handoff with the three pinned Issue #885 Expense SQL files.

**Preflight is read-only**; apply requires exact-source-SHA approval, the protected staging reviewer and typed confirmation, followed by verified RLS/ledger postflight. It is not a substitute for matching API/web staging deployment, authenticated tenant/receipt acceptance, independent feature review, or production release approval. The broad `deploy-staging-migrations.yml` must not be used to bypass this mismatch.

## PDF beta review repair

The [Beta Evidence reference](testing/BETA_EVIDENCE.md) now documents dedicated foreign-owner synthetic fixtures and verified Proposal existence before accepting PDF denial. The [cohort runbook](operations/INVITED_BETA.md) requires exact-release PDF renderer results as well as visual acceptance. These source changes do not provision accounts or authorize release.

## Staging identity and promotion notes — 2026-11-09

[Draft PR #958](https://github.com/404TradeOS-LLC/TradeOS/pull/958) preserves staging's documented public `/ready` data-plane project identifier and pooler-safe read-only Prisma preflight on `main`. See [production health behavior](PRODUCTION_HEALTH.md), [repository governance](REPOSITORY_GOVERNANCE.md), and [beta evidence safeguards](testing/BETA_EVIDENCE.md). Repository source parity and green tests do not independently prove Vercel environment bindings or authorize a protected staging deployment.


### PR Commander unattended execution proposal (PR #967, 2026-11-11)

A draft workflow change proposes optional scheduled write execution gated by **both** `TRADEOS_PR_COMMANDER_WRITE_ENABLED=true` and `TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED=true`. Until the change passes hosted checks, review, a verified manual armed run, and explicit owner activation, scheduled sweeps remain read-only. No migration, staging, production, review, or branch-protection gate is relaxed. See [PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

## Verified staging test fixture — 2026-11-12

The Beta Evidence workflow exposes the same explicit TEST Org credential option
as Playwright evidence. The staging orchestrator selects the verified synthetic
owner and exact UUID; missing credentials fail closed without account fallback.
See [Beta Evidence fixture selection](testing/BETA_EVIDENCE.md#smoke-tenant).

Production migration target preflight also rejects decoded `host` query keys,
including percent-encoded spellings, because Prisma gives that parameter
precedence over the validated URL authority. Approved direct and session-pooler
connections retain their existing validation; errors never include credentials.

The main-only, protected staging [actual public database restore rehearsal](operations/staging-database-restore.md) retains only sanitized seven-day evidence; raw backups stay ephemeral and source access is read-only. Passing this workflow does not certify Auth/storage or production recovery. The dispatch-only, dark [backup workflow](operations/BACKUP_NIGHTLY_WORKFLOW.md) (`backup-nightly.yml`, stacked on #1654) dumps the DB and exports storage objects, age-encrypts both, and copies them to a dated Cloudflare R2 prefix; it has no schedule and fails closed until Billy enables R2 and places the backup secrets himself.

The [staging restore rehearsal](operations/staging-database-restore.md) includes actual private dependency DDL without private table data; only sanitized receipts are retained, and disposable service logs cannot expose failed SQL.

## Crew GPS staging acceptance

The [crew GPS staging runbook](operations/staging-crew-gps.md) covers the protected migration, exact candidate deployment identity, two-tenant phone and supervisor checks, and payroll CSV verification.

## ABC sandbox catalog import

See the import evidence and capacity settings for the default reserve, operator overrides, and resume behavior. [Import runbook and evidence](architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md).

## ABC catalog live RLS evidence workflow — #1331 thread-11 (2026-12-15)

The manual-only [ABC catalog RLS evidence workflow](../.github/workflows/abc-catalog-rls-evidence.yml) is the dispatch path for the #1331 thread-11 live RLS proof: it runs only `app/tests/abc-stored-catalog-rls.integration.ts` against the Layerbase staging catalog with synthetic rows. It is `workflow_dispatch`-only, the job runs only from `main`, and dispatch requires typing the exact confirmation `RUN_ABC_CATALOG_RLS_EVIDENCE`. Both role URLs (`ABC_CATALOG_READ_DATABASE_URL` and `ABC_CATALOG_WRITE_DATABASE_URL`) are injected from the `abc-sandbox` GitHub environment and are never echoed. The run fails closed: a missing secret fails the step, and the result check fails unless at least one test passed with zero failures and zero pending/skipped tests — a skipped suite is not a pass. Per design #1271 §2 the reader URL stays out of the import workflow; this dedicated evidence workflow is the one deliberate exception. The reader secret has not yet been placed in `abc-sandbox`, so the proof has not run and thread-11 remains open until a green dispatch is recorded.
The manual-only [logo backfill staging evidence workflow](../.github/workflows/logo-backfill-staging-evidence.yml) is the governed operator shell for #870 check 7: dispatch-only from `main` with the exact confirmation `RUN_870_LOGO_BACKFILL_DRY_RUN`, inside the `staging` environment, proving the staging database identity (`qfbgdkbamfaasmtjfyru`) before running the PDF logo backfill dry run with `writes=false` asserted. Secrets are never echoed; `SUPABASE_SERVICE_ROLE_KEY` stays out of the staging environment, so a storage-URL-only logo reports `skippedUnverified`. TLS is `sslmode=require`; verify-full failed closed on dispatch 50735623451 pending Supabase CA pinning.

## Vercel preview guard workflow (2026-12-23)

`vercel-preview-guard.yml` cancels superseded and draft-PR preview
builds that are still building/queued (never READY/finished, never
main/staging/production), bounding deployment waste under the rolling
guard. Live end-to-end proof is owed after merge. The job is skipped
for `dependabot[bot]` actors: Dependabot-triggered runs receive
Dependabot secrets, not Actions secrets, so `VERCEL_TOKEN` is empty, and
Dependabot branches are not preview-allowlisted, so there is nothing to
cancel (the deterministic guard failure on PR #1714). Do not add
`VERCEL_TOKEN` to Dependabot secrets; every other actor keeps the guard
unchanged.
## S048 rc-smoke repair (2026-12-23)

The S047 rc-smoke suite was repaired to the shipped flow and synthetic
TEST Org fixtures and passed against staging (run 51486932772; details
in `docs/operations/S048_BETA_ONBOARDING_EXECUTION_RECORD.md`). A
confirming dispatch from `main` after the repair merges is still owed;
S048 remains IN_REVIEW on its founder-owned PENDING rows.
## TOTP two-factor, dark-flagged (2026-12-23)

App-level TOTP implemented behind `TOTP_ENROLLMENT_ENABLED` /
`TOTP_ENFORCEMENT_ENABLED` (both default off, nobody enrolled, no
production enablement): additive migration
`20261224020000_add_totp_full_implementation`, local-login challenge
and Supabase `session_id`-bound proof, org `mfa_policy` default
`optional`. Enablement still requires staging migration + evidence,
key placement, Billy-approved production migration, and Billy's own
enrollment custody step.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1625 | feat(a11y): static accessibility guard pinning S095 baseline |
| #1631 | feat(athena): formula planner routing + consolidated enablement proof dispatch, dark (Lane 6) |
| #1632 | ci(s096): nightly regression timeouts, retained run-scoped logs, flaky rules |
| #1652 | feat(knowledge): corpus freshness report + dark dispatch workflow |
CI runtime note (2026-12-27, draft held): all workflow `node-version` pins
are Node 24, matching `engines: 24.x` in root/app/web `package.json` and
`.nvmrc`; `scripts/__tests__/ci-scope.test.mjs` guards the pin so CI cannot
drift back to Node 20 silently. Verify-repository scope detection is the
fail-closed `scripts/ci-scope.mjs`: unclassified paths, empty diffs, and
diff failures run app + web + root script suites, `scripts/`/`forge-*`
changes run the Root script tests (`pr:test`) job, and the aggregate
required checks fail when scope detection produces no verdict instead of
passing vacuously.

Note (2026-12-29, integration C-M4): #1631 enable stack merged dark via integration batch; flags OFF, leads dark, staging proof post-merge, production click remains Billy's. Nothing enabled or sent.

Note (2026-12-29, Tier 2 batch C, held draft): the dark backup workflow's restore-verify jobs list from the bucket root so `selectRestorePrefix` receives `<target>/...` paths (listing inside the target stripped the prefix and rejected every entry). Workflow remains dispatch-only and dark; nothing dispatched.

## Prisma 7 migration — merged, serving staging (2027-01-01)

PR #1773 (merged 2027-01-01, `143f12c82`) moved Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merged 2027-01-01 (`143f12c82`, PR #1773) after Render-staging
displacement proof; staging serves Prisma 7, production runtime
proof waits for Vercel serving return (Jan 23, 2027). This
document's shipped-behavior claims are otherwise unchanged.

SEC-1 legacy portal retirement (2027-01-01): `.github/workflows/retire-legacy-portal-staging.yml` is a manual, main-only, staging-pinned workflow that inspects and (in retire mode) deletes the legacy `customer-portal` Supabase Edge Function from staging. That function has no source or caller in this repo; the canonical portal is the Express `/api/v1/customer-portal` router. Production has no Edge Functions and this workflow cannot select it.

> Jan 1, 2027: invoice/portal balance semantics are owned by `app/modules/invoices/balance.ts`; see `docs/modules/invoices-and-payments.md`.

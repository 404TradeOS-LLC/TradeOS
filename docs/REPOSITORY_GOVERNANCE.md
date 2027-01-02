---
status: current
owner: platform
last_verified: 2026-12-25
source_of_truth: true
related_code:
  - AGENTS.md
  - scripts/pr-preflight.mjs
  - scripts/pr-body-check.mjs
  - scripts/sprint-state-check.mjs
  - scripts/live-sprint-evidence-check.mjs
  - scripts/__tests__/pr-preflight.test.mjs
  - scripts/__tests__/pr-body-check.test.mjs
  - .github/workflows/docs-consistency.yml
  - .github/workflows/reconcile-production-migration.yml
  - .github/workflows/verify-repository.yml
  - .github/workflows/deploy-migrations.yml
  - .github/workflows/provision-staging-s052-identities.yml
  - .github/workflows/dependabot-patch-automerge.yml
  - .github/workflows/pr-maintenance.yml
  - .github/workflows/dependency-review.yml
  - .github/workflows/workflow-security.yml
  - .github/workflows/nightly-repository-health.yml
  - .github/workflows/preview-smoke-check.yml
  - .github/workflows/sprint-governance.yml
  - .github/workflows/migration-safety.yml
  - .github/workflows/s036-index-evidence.yml
  - app/scripts/s036-index-evidence.sh
  - .github/workflows/stale-pr-check.yml
  - .github/workflows/s027-browser-evidence.yml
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
  - .github/workflows/nightly-full-regression.yml
  - .github/workflows/workflow-health-report.yml
  - .github/workflows/rc-smoke.yml
  - .github/workflows/repair-rc-beta-vercel.yml
  - .github/workflows/abc-catalog-rls-evidence.yml
  - .github/workflows/logo-backfill-staging-evidence.yml
  - .github/workflows/backup-secrets-transfer.yml (one-off masked BACKUP_* secret placement, Billy Dec 30)  # one-off, delete after use
  - .github/pull_request_template.md
  - .github/PULL_REQUEST_TEMPLATE/
  - .github/ISSUE_TEMPLATE/
  - .github/labels.yml
  - docs/TRADEOS_BIBLE.md
  - docs/ENGINEERING_COMMAND_CENTER.md
  - docs/SPRINT_BACKLOG.md
  - docs/SESSION_HANDOFF.md
  - docs/CI_ACCELERATION.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
  - docs/decisions/ADR-004-worktree-policy.md
---

# Repository Governance

S096/S098 DONE (2026-12-30): integration batch PR #1789 merged as squash `0e613cb1f`; retained nightly/RC run (S096) and retained staging s098 run + dispatcher-fixture provisioning (S098) are post-hoc certification, recorded in `docs/SPRINT_BACKLOG.md`.


S096 update (2026-12-30, lane D): scheduled full-regression evidence implemented — nightly cron + release-candidate dispatch with exact-SHA identity guard, identity/app-unit/integration-RLS/migration/browser/web jobs, redacted diagnostics + run manifests (`scripts/s096-regression.mjs`), stale artifacts fail, flaky ownership explicit, read-only/no secrets/no production mutation. DONE on merge (merged=DONE); first retained nightly/RC run is post-hoc certification. Contract: `docs/testing/S096_SCHEDULED_FULL_REGRESSION.md`.
S098 update (2026-12-30, lane D): multi-role multi-viewport contractor evidence implemented as bounded `s098` beta-evidence scenario (owner/admin/dispatcher/technician/customer matrix, console/network + credential scan + tenant denial, validator-gated; dispatcher fixture unprovisioned = exact gap, retained staging run post-hoc). DONE flip follows merge (merged=DONE). Contract: `docs/testing/S098_MULTI_ROLE_EVIDENCE.md`.


## Dec 25 note — serving pause changes no gate (2026-12-25)

The 2026-12-24 Vercel serving pause (402 `DEPLOYMENT_DISABLED` until 2027-01-23 unless Billy chooses an upgrade) does not loosen any rule in this document: merge bar, standing founder authorization scope, and hard gates (passwords, money, invoices/payments, production deletion beyond clearly synthetic records, pushing straight to main, Crowell Condo Two stop, production-environment approval as Billy's click) are unchanged. Local-only work while serving is paused still lands through the same PR/evidence path once serving returns; a local commit is not merged, promoted, or verified live. See CURRENT_STATE.md "Dec 25 state".

## Sprint evidence gates removed — merged = DONE (Billy, 2026-12-30 13:42 EST)

Billy removed sprint evidence/certification gates as DONE and sequencing blockers: a sprint whose implementation is merged to `main` is `DONE`, and retained evidence runs, certification, and pixel/staging acceptance are post-hoc follow-ups recorded in `docs/SPRINT_BACKLOG.md`, never a reason to hold the next sprint or keep a merged sprint `IN_REVIEW`/`READY`. Applied 2026-12-30: S048, S061, S062, S063, S094, S102, and S103 marked DONE on their merged evidence (post-hoc certification owed, listed per sprint); S097 promoted, then DONE via PR #1621 merged 2026-12-30; no numbered sprint is `READY`. This loosens sequencing only. Unchanged: every hard gate in the standing authorization below (money, passwords/secrets, invoices/payments/customer money, production enablement/livemode/sends, production-data deletion beyond clearly synthetic records, pushing straight to `main`, bypassing protections, reviews as Billy, others' holds, Crowell Condo Two stop, production-environment approval as Billy's click); the merge bar; the at-most-one-`READY` invariant; budgets/sample floors (never loosened to pass); and DONE ≠ enabled — dark slices stay dark until their own staging proof and enablement word. A sprint with unmerged remainder (e.g. S089 quantity/rate) is not DONE under this rule.

## Autonomous workstream continuity — PR #979 (proposed)

The standing founder direction authorizes routine repository investigation, bounded repairs, branch/PR preparation, exact-head review reconciliation, and permitted low-risk auto-merge *only through the existing protected pull-request path*. At the end of a completed mission, the coordinator may begin a **new** eligible mission with a fresh overlap check, base verification, and branch/worktree; no cross-task branch reuse or duplicate PR. This does not confer new GitHub token permissions, bypass required checks/review conversations, or replace ADR-009's per-PR evidence (the record now cites the 2026-11-21 blanket authorization instead of a per-item word). Read-only tasks remain read-only. Schema, secrets, billing, tenant isolation, financial correctness, and release certification require their established decisions and approvals; staging-environment approvals are agent-permitted when the staging candidate is verified, and production touches are agent-permitted within the task's scope (never delete production data outside the synthetic-record carve-out in delegation (g) below, send invoices/payments, or change customer financial records). Tools and dependency failures must be classified, safely repaired in scope where possible, or recorded before independently eligible work continues.

The authorization recorded here is now made permanent in the "Standing founder authorization — permanent, 2026-11-26" section below, which extends it to undrafting and production-migration approval and is the authoritative record.

## Standing founder authorization — permanent, 2026-11-26

The founder's standing authorization is permanent and is the source of truth for what agent lanes (Forge, Codex, ChatGPT sessions, and any future lane) may do without a per-item founder word. It extends the 2026-11-21 removal of the per-item founder-word gates — merges, review dismissals, staging-apply gate clicks, and production touches, confirmed three times that day — to the remaining pause points: undrafting and production-migration approval. Where earlier sections record the 2026-11-21 removal in narrower terms, this section governs. Lanes must follow this section; if it conflicts with a lane's local instructions, this document wins. On 2026-12-17 the founder adopted a three-item gate-loosening package, recorded as delegations (f)–(h) below with matching carve-outs in the gated list; nothing beyond those three items was loosened. On 2026-12-20 the founder removed two further hard gates: CodeQL alert dismissal is delegated under delegation (i), and the production-deletion exception in delegation (g) was expanded from "Demo — "-prefixed records to clearly synthetic test records. Capped infrastructure spend was considered the same day and was NOT approved; money commitments remain gated.

### Delegated without a per-item founder word

Any agent lane may, without asking the founder for that item:

(a) merge a PR that passes the merge bar (non-draft, genuinely green required checks on the exact head, current branch, zero unresolved threads, no standing change request, no do-not-merge hold, ADR-009 record where required);
(b) dismiss a review after verifying its findings are addressed on the current head — dismiss ALL of a reviewer's stale `CHANGES_REQUESTED` reviews, including ones on superseded heads, not just the newest;
(c) click a staging-apply gate when the staging candidate is verified;
(d) undraft a PR that meets the READY checklist below;
(e) approve the decision to run a production migration that already applied cleanly on staging;
(f) close a PR as superseded only when the superseding PR is merged, the closed PR's diff is provably contained in the superseding change with the evidence stated, and the close comment cites that evidence — if containment cannot be proved, closing stays gated (2026-12-17);
(g) delete clearly synthetic production test records — records carrying the "Demo — " prefix from the founder-requested demo set, records whose contact identity is an `example.com` email address or an 812-555-01xx phone number, and "Delete Me" fixtures — with the exact deletion list logged before and after every deletion; real customer records never qualify, and if synthetic provenance is ambiguous in any way, deletion stays gated (2026-12-17; expanded 2026-12-20);
(h) undraft a non-READY draft solely to run full checks, only with the `status:do-not-merge` hold label attached first (label in place before undrafting); the PR must be re-drafted or keep the hold until every other READY criterion is met, at which point the lane that set the hold under this delegation may remove it without a founder word; undrafting past unmet readiness criteria for merge remains prohibited (2026-12-17);
(i) dismiss a CodeQL (code-scanning) alert only when the lane proves it is a false positive with recorded evidence — the dismissal comment must state the proof that the specific finding is false or that the flagged path is unreachable (for example, the flagged path is unreachable from any entry point, or covered by a binding/integration test that demonstrates the safe behavior, citing the test or code); scaffold status alone is never proof — scaffold code can be reachable and contain a real vulnerability, so a scaffold-only path still requires unreachability evidence; an alert that is a real finding, or whose false-positive status cannot be proved with evidence, still blocks and escalates to the founder — it is never dismissed under this delegation (2026-12-20).

### READY checklist

A PR is undraftable / mergeable only when ALL of the following hold:

- non-draft (or being undrafted now);
- genuinely green required checks on the exact head;
- branch current with `main`;
- zero unresolved review threads;
- no standing `CHANGES_REQUESTED` from any reviewer (dismiss ALL of a reviewer's stale ones on superseded heads, only after verifying the findings are addressed on the current head). Enforcement is the shared head-bound review verdict in `scripts/review-verdict.mjs`, consumed identically by PR Commander (`evaluateGate`) and the native merge queue (`queueBlockers`): standing = a reviewer's latest non-dismissed review is `CHANGES_REQUESTED`, bound to the exact head SHA, missing review evidence fails closed. The GitHub ruleset requires zero approving reviews, so this verdict — not the platform — is the enforcement; zero mandatory human approvals is preserved. The migration ledger gate (`scripts/compare-migration-ledger.mjs`) likewise compares applied `_prisma_migrations.checksum` values against sha256 of the candidate `migration.sql` files and fails closed on mismatch;
- no do-not-merge hold;
- PR body complete per the 10-section template;
- the PR's own stated readiness criteria met — if the body says NOT READY pending independent review or staging acceptance, the lane must meet those criteria first or leave the PR drafted; never undraft past unmet criteria for merge (the sole exception is undraft-for-CI under delegation (h), with a do-not-merge hold attached first);
- for production migrations, the migration applied cleanly on staging first.

### Still gated — needs Billy's explicit per-item word, no exceptions

- secret creation or rotation;
- deleting production data (sole carve-out: clearly synthetic test records under delegation (g) — "Demo — "-prefixed demo records, `example.com` / 812-555-01xx identities, "Delete Me" fixtures — with the deletion list logged every time; real customer records remain gated);
- sending invoices, payments, or refunds;
- changing customer financial records;
- pushing to `main`;
- bypassing branch protections or rulesets;
- posting GitHub reviews as Billy;
- closing PRs as superseded (sole carve-out: provably contained diffs under delegation (f));
- undrafting drafts that are not READY (sole carve-out: undraft-for-CI under delegation (h));
- do-not-merge holds — only the setter or the founder removes one (the setter removing its own delegation-(h) hold once every other READY criterion is met needs no founder word; anyone else removing a hold stays gated);
- passwords — Billy types them; agents never generate or keep them;
- dismissing a CodeQL alert that is a real finding or not proven false-positive with evidence (sole carve-out: evidence-proven false positives under delegation (i));
- money commitments and spending, including capped/recurring infrastructure spend (considered 2026-12-20, not approved).

### GitHub production-environment approval remains Billy's click

The production GitHub Environment's reviewer approval is enforced by GitHub on Billy's identity and cannot be delegated or clicked by a lane. The standing authorization in (e) covers the decision to proceed with a production migration that passed staging; it does not and cannot cover that approval click. Lanes prepare everything for that approval — verified staging application, exact head, migration rehearsal, rollback plan — and present it as a one-tap decision; they never bypass it.

### ADR-009 record

The ADR-009 record is still written in the PR body for protected categories (migrations, auth, RLS, secrets, production, workflow-permission changes), citing the 2026-11-21 blanket authorization and this 2026-11-26 permanent extension instead of a per-item word.

### PR Commander staging proof and holds

Apply `needs-staging-proof` when a PR requires two-tenant staging verification. The Commander reads current labels and paginated GitHub label history, so removing the label leaves the proof requirement in effect. After verifying a passing staging run for the exact PR head, a repository administrator records it in a standalone PR comment:

```text
Staging proof: <full head SHA> https://github.com/404TradeOS-LLC/TradeOS/actions/runs/<run ID>
```

Only unedited attestations count. Post a fresh comment for corrections or a new head. The Commander includes the accepted run URL in its verdict artifact and comment. A current `do-not-merge` label remains a hard stop even when staging proof is recorded.

### PR Commander boundary

The PR Commander workflow itself still has no undraft or migration-apply path — it escalates those for an agent lane to handle under this section. Nothing here grants the Commander new write paths.

## Required app build memory

The Verify repository workflow gives the app build step, the app typecheck step, and the integration-test step a 4 GiB Node heap limit. Workflow changes enter app verification scope so compiler and audit changes are exercised by the same required workflow.

## Invited PDF beta evidence boundary — 2026-11-06

The opt-in `beta_pdf` scenario uses the existing Beta Evidence workflow, concurrency, synthetic identities, nonproduction guards and credential scan. Exact SHA correlation is mandatory; foreign Customer/Project/Estimate/Athena and Proposal PDF denials are required. Retained PDF bytes must match the current run's receipt and saved Proposal identity at all four widths; a single-width result remains PARTIAL. It does not execute downstream Send/Accept/Contract/Invoice operations or grant release approval. Authentication, target and isolation reports now carry run identity; stale reports cannot certify this scenario. The narrower founder-approved cohort scope does not mark numbered sprints complete or waive protected schema/security/deployment/recovery gates. See [the runbook](operations/INVITED_BETA.md).

## Proposed staging Job handoff migration source boundary — 2026-10-30

The manual `staging-job-handoff-migration.yml` must run trusted main code inside
the existing staging Environment and migration concurrency group. Only the
checksum-pinned Job SQL is read from the source SHA; no feature checkout,
dependency, schema or script executes with the database secret. Preflight is
the default. Apply additionally requires the protected staging variable
`STAGING_JOB_HANDOFF_APPROVED_SHA` to equal the full input SHA and the typed
`APPLY_STAGING_JOB_HANDOFF` confirmation. Environment approval remains mandatory.
The full ledger names/checksums and jobs RLS/schema are checked before and after
apply; unrelated pending migrations fail closed. The workflow is proposed, not
executed or approved by this documentation. See the
[operator plan](operations/staging-job-handoff-runner.md).

## Beta Evidence S053 saved-line identity and tenant-denial contract — 2026-11-05

The opt-in S053 path must reconcile the real Apply acknowledgement with the retained reviewed request and authorized organization-scoped Estimate detail read. A saved result is valid only when each visible UI row maps one-to-one to an acknowledged line and the reviewed target, normalized description, and four-decimal persisted quantity agree. After a hard reload of the existing Estimate builder, the same saved IDs, targets, descriptions, and quantities must still match. Unit tests exercise the identity and reload helpers; source-text assertions and CI do not certify a deployed run.

S053 requires a foreign Estimate ID for authenticated API detail GET denial (403/404); that probe runs without a Project fixture. A nested browser-route observation is optional and requires the corresponding foreign Project ID. The same scenario continues to deny foreign Athena draft/apply requests. Canonical and S052 retain their Customer/Project fixture requirements. Do not weaken tenant guards or infer acceptance from a passing harness: full evidence still requires the protected operator workflow, an approved non-production target, exact deployment-SHA correlation, synthetic identities/fixtures, and retained PASS artifacts. No authentication permission, RLS, schema, or financial calculation changes are authorized by this evidence-only workflow.

## Production migration target identity proposal — draft, 2026-11-12

A separate draft security hardening slice proposes a mandatory production-admin URL identity assertion **before** `deploy-migrations.sh` executes. The check must reject staging and arbitrary hosts, unexpected pooler regions/project usernames, transaction pooling port 6543 and non-main refs; only canonical production project `kssaceuetdjwfqnbzhly` (region `us-west-2`) may pass. It must not log credentials. The production workflow retains its existing event triggers and `production` Environment; this guard is additional defense in depth, **not** proof that the current Environment requires reviewers. Current owner verification, protected migration approval, maintenance window and schema/application sequencing remain mandatory. The change is a draft proposal, not applied to production.

## Staging migration schema-ledger preflight — 2026-10-27

The protected, manual `.github/workflows/deploy-staging-migrations.yml` must fail before any Prisma migration if the historical invoice expand columns already exist but `20260902193000_rename_invoice_line_price_columns` is not recorded as applied, or if an applied expand migration's expected columns are missing. This guards against a dual-tool migration history collision observed in Supabase Staging. The safe response is to reconcile the schema and both ledgers with reviewed evidence; do not delete a ledger entry, stamp a migration as applied, or proceed to the invoice contract phase without confirming that older Preview writers are retired. The workflow remains staging-only, `main`-restricted and under the existing Environment approval gate.

The companion reconciliation workflow `.github/workflows/reconcile-staging-invoice-expand.yml` (also `main`-restricted, confirmation-gated, and staging-environment-approved) records an already-applied invoice expand migration with `prisma migrate resolve --applied` and makes no schema change. Its staging-identity check accepts the direct staging database host and the staging Supabase Transaction pooler host (`aws-0-us-east-2.pooler.supabase.com`), because GitHub runners cannot reach the direct host over IPv6. The pooler hostname is regional rather than project-specific, so for pooler URLs the guard additionally requires the connection username's project-ref suffix to equal the staging project ref; the staging-environment secret's provenance and the workflow's read-only staging assertions remain further safeguards. For Prisma CLI `migrate resolve`, the workflow uses direct PostgreSQL or session pooling on port 5432, converting a protected staging Transaction-pooler URL from port 6543 without altering its hostname or project-bound username.



## Staging repair workflow authorization boundary — 2026-10-27

The manual Supabase-auth recovery workflow `.github/workflows/repair-staging-supabase-auth.yml` is a privileged staging-only operation even though it writes only the Vercel `SUPABASE_URL` Preview variable scoped to branch `staging`. Its job MUST run from `main` and reference the canonical `staging` GitHub Environment so the existing required reviewer and main-only deployment restriction apply *before* secrets become available. The typed `REPAIR_STAGING_AUTH` confirmation, hardcoded Supabase staging project ref, Vercel team/project identity, exact Git SHA and runtime `/health`/`/ready` checks are additional defenses, not substitutes for the environment gate.

Do not expose the repository-level `VERCEL_TOKEN` to an entire workflow job: use the secret only on the explicit confirmation, token-validation, environment-repair and guarded deployment steps. Prefer the CLI's `VERCEL_TOKEN` environment authentication to `--token` arguments, which can expose credentials in process listings. Checkout, dependency installation and unrelated actions must not receive the secret. Contract assertions in `scripts/__tests__/rc-smoke-contract.test.mjs` enforce this requirement.

For staging deployment certification, Vercel Preview variable identity (API and web), staged database migrations/RLS, matching backend/frontend commits, authenticated multi-role workflow evidence and clean runtime checks are independent gates. A healthy old staging build or a path-based ignored build cannot satisfy them. If Vercel metadata reads return 403, stop rather than broadening production access, copying unverified secrets, or weakening deployment protection. The October 27 audit identified this explicit access blocker; resolve it through least-privilege authorized access before staging rollout.

## Staging environment branch policy and workflow psql authoring — 2026-12-01

The `staging` GitHub Environment's deployment branch policy allows only branches `main` and `staging`. A `workflow_dispatch` run of an environment-gated workflow from any other branch fails at startup before any step runs — no runner, no secrets, no logs (proven by run 46791876108 of the fixed S052 provisioning workflow from its fix branch). Do not add feature branches to the policy to work around a failed dispatch; re-run from `main` after the fix merges instead.

Workflow authors using psql must never pass `:'variable'` interpolation inside a `psql -c` command string: psql sends the literal `:'variable'` to the server, which fails with `syntax error at or near ":"`. Use a heredoc/stdin query, as the insert steps of `.github/workflows/provision-staging-s052-identities.yml` already do. Proven by run 46789866855 (Dec 1, 2026): that run's foreign-membership verification count query used `-c` with `:'foreign_email'` and failed even though both inserts had committed; PR #1240 fixed the query to the heredoc pattern with the fail-closed count check unchanged.


## ABC supplier preview workflow security — 2026-10-09

The manually dispatched `.github/workflows/preview-abc-supply-material.yml` is a production-scoped **read-only operator preview**, not permission to create a Material. It accepts exactly one reviewed ABC supplier product key and two validated UUID inputs. Its `production` Environment and restricted application database role are mandatory, and `runWithBackgroundDatabaseSession` checks active tenant owner/admin membership and `costbook.manage` without granting roles. It cannot accept `--apply`, initial costs, or approval confirmations. Protected approvals, branch governance and the separately authorized activation command remain intact. Log output is restricted to the existing operator's candidate summary; no database credential or OAuth token is echoed.


The S027 Costbook evidence workflow shares the Beta Evidence concurrency group
and runtime-authentication seam. It verifies a Ready non-production web
deployment and its full commit through Vercel before and after capture, requires
confirmation that the test tenant is sanitized before creating equipment fixtures, and removes only
fixtures created by that run. Session files remain outside the repository and
uploaded artifacts; failure diagnostics are published only after credential
scanning. Passing runner tests alone are not S027 completion evidence.

This document defines the required repository workflow for TradeOS. The Bible defines doctrine, the Sprint Backlog defines executable work, and this file defines repository controls and merge discipline.

## Monorepo and AI-agent boundary policy

TradeOS first-party product capabilities remain in one governed monorepo unless a future architecture decision explicitly establishes a separate repository boundary. Codex projects, threads, or agent missions are context and execution boundaries, not repository boundaries; they should operate from the monorepo root while claiming only the paths required for the bounded mission.

Athena is the shared AI/orchestration platform layer. Its canonical package location is `packages/athena/`, and it owns the AI kernel, tool registry, context engine, router, action framework, and shared AI interfaces. Athena must not own Costbook, estimating, dispatch, CRM, Field Tech, or other domain business rules. Domain implementations retain ownership of their data and invariants and expose capabilities to Athena through explicit contracts or tool registration.

Existing `app/` and `web/` deployable boundaries remain authoritative during RC1 hardening. Do not perform broad code movement merely to make the repository resemble a target package layout. Introduce `packages/costbook/` only when shared Costbook logic has a demonstrated reusable package boundary. Any later repository split or dependency-direction change requires explicit architectural documentation and must preserve the source-of-truth hierarchy and CI/governance controls defined here.

Customer magic-link portal changes are governed by ADR-010. They must preserve
the separate non-staff principal, hashed single-use access tokens, short-lived
hashed sessions, forced RLS, customer/tenant resource checks, and the narrow
contract-signing policy; they may not broaden staff roles or legal-signature
claims.

## Live-state verification rule

GitHub rulesets, branch protection, required checks, merge methods, and review requirements are external state. They must be verified directly in GitHub before being described as current.

Do not preserve dated statements such as “no rulesets exist” or “one approval is required” as present truth after configuration may have changed.

This repository's `main` protection is configured entirely through GitHub Rulesets (`GET /repos/{owner}/{repo}/rulesets`), not the legacy branch-protection API. The legacy `GET /repos/{owner}/{repo}/branches/main/protection` endpoint returns `404 Branch not protected` here regardless of the active ruleset — that 404 is expected and does not mean protection is missing. Always check `/rulesets` (and each ruleset's own detail endpoint) before concluding `main` is unprotected.

## Required protection target

Protect `main` with a branch ruleset that:

- requires a pull request before merging;
- requires the branch to be current with `main`;
- requires all configured status checks to pass;
- requires conversation resolution;
- blocks force pushes;
- restricts deletion of `main`.

Expected verification jobs are:

- `Docs consistency` (validates required PR-description structure first, then runs PR-preflight tests, autonomy-reconciliation regressions, and documentation ownership validation);
- `App lint, unit tests, and build` (for pull requests that change `app/**` or `packages/knowledge-engine/**`, runs Prisma schema validation, a high-severity production-dependency audit, TypeScript typechecking, backend unit tests, the `athena:contracts`, `athena:smoke`, and `athena:perf` named gates, the backend build, the root-level `costbook:audit-provenance` Costbook Knowledge Engine provenance/data-quality audit (blocking on structural defects — duplicate IDs, missing identity fields, non-numeric costs, dangling assembly references — never on missing-provenance/source/confidence warnings), and a tracked-source cleanliness check; for unrelated pull-request diffs the same required job reports success without expensive setup);
- `App integration tests` (for every pull request, merge group and main push, executes the production migration-deployment rehearsal against isolated PostgreSQL followed by the live integration/RLS suite; it is not path-scoped and does not wait for the ordinary app lane);
- `Web lint and build` (for pull requests that change `web/**`, runs a high-severity production-dependency audit, frontend unit tests, lint, build, and a tracked-source cleanliness check; for unrelated pull-request diffs the same required job reports success without expensive setup).

Pushes to `main` run every app, integration, and web lane in full. App/Web child-lane path scoping is an execution optimization; the required integration job always executes: the required check names remain unchanged, each required job still reports, and the changed product lane receives its full verification surface.

Within `Verify repository`, App typecheck, unit tests, Athena contracts/smoke/perf, and build/dependency-audit work may run as independent child jobs; Web tests, lint, and build/dependency-audit work may do the same. The existing required summary-job names above remain the stable branch-protection contract, and each summary fails if any required child lane for its changed surface fails. Parallelization changes wall-clock execution, not verification scope.

Supplemental workflows such as `Sprint governance`, `Migration safety`, `PR branch currency`, `Live documentation reconciliation`, `Merge readiness`, authenticated browser evidence, nightly full regression, and workflow-health reporting provide earlier or richer evidence. Their presence in the repository does not make them required branch-protection checks or grant merge authority; only live GitHub ruleset configuration can do that. `docs/CI_ACCELERATION.md` documents their operating intent and credentials/evidence boundaries.

The dedicated `Dependency review` workflow is an additional pull-request security signal. It runs with read-only repository contents access and fails when a pull request introduces a dependency with a known high or critical vulnerability. It complements the package-manager audits in the normal verification workflow; it does not replace them. The workflow uses `actions/dependency-review-action@v5`, whose internal Node 24 runtime is isolated from the explicit Node versions used for TradeOS workload verification. PR #1056 refreshes the action from v5.0.0 to v5.0.1 (SHA-pinned to `bbc44d14a204704ccc493733616cd1e93a0321ec`) as CI-runtime maintenance only; the `fail-on-severity: high` threshold, read-only contents access, and workflow permissions, secrets, and triggers are unchanged. Whether `Dependency review` is a required branch-protection check is live GitHub state and must be verified before being described as enforced.

A green required-check set is the minimum evidence for autonomous merge eligibility. Agents must not weaken, skip, mark non-blocking, or remove a gate merely to make a PR mergeable. A failing security audit, schema validation, migration rehearsal, test, typecheck, lint, build, or clean-tree check in a relevant lane is a real blocker until root-caused and either repaired or explicitly approved through a governance change. S041 PR #351 and its completion-evidence lane are the current example of this one-lane process: legacy SQL role semantics remain fail-closed while application permission gates are verified separately, and the merged evidence records the final repository truth.

The exact GitHub check names remain the source of truth and must be verified before editing the ruleset.

Workflow action implementations must stay on supported action-runtime majors. Upgrading `actions/checkout` or `actions/setup-node` to a supported major is maintenance of the CI execution environment; it does not by itself change the explicit `node-version` values used to test or deploy TradeOS. As of 2026-08-18, workflow checkout call sites are maintained on `actions/checkout@v7.0.1`; this patch refresh does not change application runtime policy.

PR #308 applies the same CI-runtime-maintenance principle to `actions/upload-artifact`, moving the existing RC smoke and S027 browser-evidence artifact steps from v6 to v7 while retaining their normal archived artifact names and paths. The workflows do not set `archive: false` or otherwise opt into v7 direct-upload behavior, and the change does not alter workflow permissions, secrets, triggers, explicit TradeOS Node workload versions, auth/RLS, schema, or product behavior.

PR #1007 applies the same CI-runtime-maintenance principle as a patch refresh within the v7 major, moving every `actions/upload-artifact` call site from v7.0.1 to v7.0.2 (SHA-pinned sites to `cf430e030ddbb5b0abf93d22962f4752f3646cd9`, tag-form sites to `@v7.0.2`) while retaining their normal archived artifact names and paths. The workflows do not set `archive: false` or otherwise opt into v7 direct-upload behavior, and the change does not alter workflow permissions, secrets, triggers, explicit TradeOS Node workload versions, auth/RLS, schema, or product behavior.

The S047 RC smoke workflow is an operator-triggered, non-production evidence
lane. Its workflow inputs offer only Preview and Staging, require a dedicated
smoke-tenant label, runtime-generated owner/admin state, an organization-matched
fresh technician login with an isolated field password, and maintained Beta
owner credentials for the authentication lifecycle, and run the authentication, golden
customer/project/estimate/proposal, contract/invoice/portal, and Dispatch/Field
checks. Mutating golden runs are additionally bound to the approved
`tradeos-costbook-web-*.vercel.app` Preview host pattern. Screenshot publication
is opt-in and requires explicit sanitized-tenant confirmation; the route script
also refuses screenshots when its target environment is production. Workflow
artifact publication always attempts to retain available failure diagnostics,
including the detailed golden report. The temporary owner storage state is
created outside the checkout with owner-only permissions and removed in an
`always()` step before publication; no serialized storage-state secret is
required or uploaded. These controls protect customer data in CI artifacts
without changing product authentication or authorization policy.

The companion `Repair staging Supabase auth configuration` workflow is a
manual, confirmation-gated operational control. Its repository contract fixes
the Vercel backend project, `staging` branch, Preview environment, and dedicated
staging Supabase/data plane. The repair provisions or reuses exactly one managed,
encrypted `TRADEOS_STAGING_FIXTURE_SECRET` scoped to the staging Preview branch,
refuses operator-owned conflicting values, masks the secret in Actions, and never
writes it to retained evidence. It rebuilds the captured staging SHA from the
fixed Git source so current project environment values are applied, verifies
team/project/repository ownership, runtime SHA, database/schema readiness,
invalid Supabase token rejection, and successful access to the dedicated
synthetic fixture using the secret-gated identity. Browser/web auth bypass is
not permitted; browser certification uses the real login/session path. A passing
repair is not authenticated browser certification or proof that staging equals
current main. Changes that broaden the repair to Production, accept an
operator-provided target/value, expose secret values, or weaken tenant/RLS
checks require explicit governance review and are prohibited by its contract
tests.

Workflow-file changes are also subject to the supplemental `Workflow security` workflow. It runs pinned `actionlint` directly on the GitHub-hosted runner and rejects default-prohibited patterns including `pull_request_target`, `permissions: write-all`, `actions: write`, `id-token: write`, and direct interpolation of untrusted event payload content into shell/script commands. Exceptions require an explicit reviewed governance change. The workflow is not part of the documented required-check set unless live branch protection separately confirms it has been added there.

**Recorded exception (2026-11-10, founder-authorized; widened 2026-11-23):** `.github/workflows/pr-commander.yml`, job `act`, `actions: write` — granted by Billy ("Policy exceprion", 2026-11-10) so the armed Commander can dispatch `pr-maintenance.yml` for REPAIRABLE behind-branch verdicts. Scope is exactly that dispatch plus, since the widening, the CodeQL on-demand dispatch: Billy's word 2026-11-23 (decision #18-A) widened the exception to also cover dispatching `codeql-autofix.yml` from the armed `act` job, at most once per Commander run and one repair attempt per head, only for REPAIRABLE PRs carrying a security reason. The exception does not cover `id-token: write`, `permissions: write-all`, `pull_request_target`, any other job, or any other workflow, and it does not authorize restructuring `codeql-autofix.yml` as `workflow_call` (the alternative Billy rejected in #18-A). The exception is implemented as a named entry in the `Workflow security` policy script (`POLICY_EXCEPTIONS`) so the check itself enforces the scope; the entry is keyed on the permission, not the dispatch target, so widening the target scope required this reviewed governance change, not a script change. End-to-end rebase dispatch additionally depends on PR #965's numeric-input fix in `pr-maintenance.yml`.

## Solo-maintainer review posture

TradeOS is currently operated by one repository maintainer. The intended solo-maintainer configuration is:

- pull requests remain mandatory;
- required checks remain mandatory;
- conversation resolution remains mandatory;
- required approving-review count is zero while there is only one maintainer;
- self-review may be recorded as a comment or audit, but it is not treated as independent approval;
- approval requirements may be raised when another qualified maintainer or reviewer joins.

The founder-only merge exception is now an accepted governance path under
[ADR-009](decisions/ADR-009-solo-maintainer-founder-merge-exception.md): when
there is no qualified independent reviewer, the founder may authorize a
founder/administrator merge after the PR records the exception and all
technical gates pass. Since 2026-11-21 the authorization is the founder's
standing blanket authorization — the per-item founder-word gates for merges,
review dismissals, staging-apply gate clicks, and production touches were
removed — so the record cites that blanket authorization instead of a per-item
word. The record must still state the authorization, unavailable
reviewer, risk boundaries, rollback/recovery plan, final-head validation,
required-check evidence, and the trigger for restoring independent review.
It must not claim that self-review is independent approval.

The live ruleset must express this posture without a broad protection bypass:
`required_approving_review_count: 0`,
`require_extra_approval_for_unattributed_changes: false`, and no bypass actor
that can skip required checks, branch freshness, conversation resolution,
linear history, deletion protection, or non-fast-forward protection. The
second setting is the specific solo-maintainer deadlock repair; it removes an
implicit approval requirement while preserving the technical gates. A later
qualified maintainer should cause the approving-review requirement to be raised.

Do not weaken CI, up-to-date requirements, deletion protection, force-push
protection, linear history, conversation resolution, or pull-request
requirements to compensate for the zero-approval setting.

## Verified default-branch controls

On 2026-08-12, and again on 2026-08-17, a read-only live GitHub verification was performed against repository `404TradeOS-LLC/TradeOS`. No repository setting or ruleset was changed by either verification. The 2026-08-17 pass corrected the Copilot-review misattribution noted below; every other bullet in this section was re-confirmed unchanged against the live ruleset.

The active `TradeOS Main Branch Protection` ruleset ([ID 18958081](https://github.com/404TradeOS-LLC/TradeOS/rules/18958081)) targets the default branch and currently contains:

- deletion and non-fast-forward protection;
- mandatory pull requests with zero required approving reviews;
- required review-thread resolution, with neither code-owner review nor last-push approval required;
- strict required-status-check enforcement, which requires the branch to be current before merge;
- the exact required checks `Docs consistency`, `App lint, unit tests, and build`, `App integration tests`, and `Web lint and build`;
- linear-history enforcement;
- allowed pull-request merge methods of **squash and rebase**;
- no configured bypass actors; and
- `current_user_can_bypass: never` for the connected user during verification.

The desired solo-maintainer policy above is now fully reflected in the
live snapshot: a read-only live ruleset read on 2026-11-10 (PR Commander
overlap audit §5) shows `require_extra_approval_for_unattributed_changes:
false` — the narrow ADR-009 ruleset change the previous paragraph described
as still pending **has been applied** since the August 2026 verification.
The earlier statement that the ruleset still reported `true` was stale;
GitHub is authoritative. No bypass actor exists, and no broad ruleset bypass
is authorized.

Copilot review is not part of ruleset 18958081 at all — it lives entirely in the separate `Code Quality Copilot review for default branch` ruleset ([ID 19465256](https://github.com/404TradeOS-LLC/TradeOS/rules/19465256)), which is configured for `review_on_push`/`review_draft_pull_requests` but currently shows `enforcement: "disabled"`. Confirmed empirically too: no `Copilot` check run appears in recent PRs' status-check rollups. It must not be described as an active enforcement layer, nor listed alongside ruleset 18958081's controls, unless a later live verification shows it enabled again.

Repository settings were read again on 2026-08-21 and confirmed that GitHub auto-merge is enabled for this repository, squash and rebase merging remain allowed, merge commits remain disabled, and server-side branch updating is available. This settings read does not replace the ruleset-specific verification requirement above.

Re-run live read-only inspection before changing these statements or editing repository controls. Documentation records observed state; GitHub remains authoritative.

## Merge posture

- prefer squash merge for normal feature, fix, and documentation PRs;
- rebase merge is also permitted by the live main ruleset when appropriate;
- do not merge a draft PR;
- do not merge with failing required checks;
- do not merge with unresolved review threads;
- verify the expected head SHA immediately before merge;
- enable GitHub auto-merge for an otherwise-safe low-risk PR when doing so removes a manual wait without weakening any required check, branch-freshness, or conversation-resolution rule;
- only merged evidence may mark a sprint `DONE`.

Dependabot patch auto-merge is a narrow convenience layer, not a branch-protection bypass. `.github/workflows/dependabot-patch-automerge.yml` may enable GitHub auto-merge only when the actor is `dependabot[bot]`, the PR originates from this repository, targets `main`, and Dependabot metadata classifies the update as `version-update:semver-patch`. Minor and major dependency updates remain manual. Enabling auto-merge does not merge immediately; all required status checks, branch-freshness requirements, review-thread resolution, and other live ruleset controls still apply. The workflow runs from the normal `pull_request` event and pins `dependabot/fetch-metadata` to the immutable v3.1.0 commit; its Node 24 action runtime is CI-only and does not change TradeOS application runtime policy.

## Native merge queue controls

`.github/workflows/merge-queue.yml` offers manual dry-run/apply and, after explicit
activation, scheduled/completed-CI enqueue operations. Only same-repository,
non-draft main PRs carrying `status:merge-queue` are candidates. A maintainer
adds that label after reviewing the current head and applicable risk boundaries.
Stop/human-review labels, unresolved conversations, unsatisfied reviews,
conflicts, incomplete evidence, and non-green head checks block entry. The
label authorizes one attempt and is consumed before enqueue; repair and explicit
new consent are required after failure or ejection.

The action loads only protected `main`, rechecks eligibility, and supplies
`expectedHeadOid` to GitHub's native enqueue API. GitHub remains the authority for
live protections and group merging. Both required-check providers run on
`merge_group`, with the complete App/integration/Web verification surface and
immutable group-base documentation validation. Their four check names stay
unchanged; PR-description validation remains specific to PR events.

Automatic entry is disabled unless `TRADEOS_MERGE_QUEUE_ENABLED=true`. Apply
requires the dedicated repository-scoped `TRADEOS_MERGE_QUEUE_TOKEN`; the
workflow's own token is read-only. Repository administrators configure this
credential and the additive queue ruleset only after the CI support lands.
The template adds an all-green serial squash queue with no bypass actors and
must not replace existing ruleset `18958081`. No committed JSON file activates
live protection. Removing an already queued entry requires GitHub's native UI;
labels or disabling the scheduler do not cancel an existing entry.

See [testing/MERGE_QUEUE.md](testing/MERGE_QUEUE.md) for activation, the required
live group-CI trial, cancellation, and rollback. No direct merge, rebase loop,
ruleset mutation, or admin bypass is implemented by this action.

## PR Commander — autonomous PR coordination (dry-run by default)

`.github/workflows/pr-commander.yml` is the autonomous PR coordinator. It
sweeps every open pull request hourly at :17 UTC (plus a read-only fast path
on `pull_request` events for the changed PR only), evaluates each PR against
the Commander's merge bar — non-draft, the four required checks green, current
branch, zero unresolved threads, no standing change request (the Commander has
no review-dismissal path; agents may dismiss a review after verifying its
findings are addressed on the current head, per the 2026-11-21 blanket
authorization), ADR-009 record where required (citing the 2026-11-21 blanket
authorization instead of a per-item word; the exact-head snapshot carries
the PR body so the gate detects the record where it is written — fixed
2026-11-23 after the snapshot never set the record flag and every migration
PR mis-evaluated as BLOCKED) — repairs what is deterministically repairable, invokes the
installed Codex app once per head for REPAIRABLE PRs the deterministic tier
could not fix (Phase 4 AI repair worker), requests
CodeRabbit re-review, and enables native auto-merge
(`gh pr merge --auto --squash`) only when every gate passes at one exact
head SHA. It composes the existing verify/merge-readiness/pr-maintenance/
CodeQL-autofix pieces and rebuilds none of them; it never assumes the native
merge queue is live.

**Dry-run is the default.** `pull_request` runs can never act, and schedule runs can act only when BOTH repository variables are exactly `"true"` (`TRADEOS_PR_COMMANDER_WRITE_ENABLED` and `TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED`); with either variable absent or not exactly `"true"`, scheduled runs are read-only. Write action additionally requires BOTH the repository variable
`TRADEOS_PR_COMMANDER_WRITE_ENABLED` set to exactly `"true"` AND a manual
`workflow_dispatch` with `mode=armed` (for dispatch runs) or the scheduled path with both variables set (for schedule runs). No agent enables the variable —
Billy enables it only after reviewing the configuration and protections.
In dry-run the Commander emits a verdict + plan per PR (artifact JSON +
run summary) and takes no write action — not even the verdict comment.

Verdicts: `MERGE_READY` (all gates pass, run armed), `DRY_RUN_ONLY` (all
gates pass, run not armed), `REPAIRABLE` (failing check, unresolved threads,
or behind branch), `BLOCKED` (draft, conflict, missing/pending required
checks, standing `CHANGES_REQUESTED`, ADR-009 required but absent, or a
protected change), `BLOCKED_ESCALATED` (3 repair attempts per head
exhausted; backoff 60 s / 120 s / 240 s, then stop). Every verdict stands on
one exact head SHA; the `act` job re-reads the snapshot and re-evaluates
before any write, and a moved head or changed verdict stops that PR with no
action. The durable record is the per-PR `pr-commander-verdict-<n>`
artifact plus one
verdict comment per PR (armed runs only), marked
`<!-- tradeos-pr-commander -->`. There is no repo state file.

Founder notification is in-repo only: the verdict comment plus the
`pr-commander:needs-founder` label, applied (armed runs only) when a PR
carries founder items. The Commander **never** dismisses a blocking review
(no dismissal path exists anywhere in it), never auto-resolves review
threads in v1 (deliberate fail-closed omission — the thread-to-fix mapping
is not established), never undrafts a PR, never applies migrations or
dispatches staging-apply/migration jobs, never changes RLS/auth on its own
authority, never touches production, never spends money, and never creates,
edits, enables, or disables a ruleset. Review dismissals, staging-apply gate
clicks, and production touches are **no longer** founder-only (2026-11-21
blanket authorization): agents may dismiss a review after verifying its
findings are addressed on the current head, click a staging-apply gate when
the staging candidate is verified, and touch production within the task's
scope — but the Commander workflow itself has no paths for those actions, so
it still escalates them for an agent to handle. Undrafting a draft that is
not READY, secret creation/rotation, closing a PR as superseded, pushing to
main, bypassing protections, posting a GitHub review, and merging a
do-not-merge hold remain founder-gated.

Copilot Agent Merge is not available as a delegation path (0 org seats, no
billing source, quota failures on review, review ruleset disabled — verified
live 2026-11-10, re-verified 2026-11-11); the Commander delegates to deterministic repair first,
the Codex AI repair worker for REPAIRABLE PRs the deterministic tier could
not fix (once per head; its repair push in this repo is UNCONFIRMED until
the end-to-end validation observes it), CodeQL Autofix for security findings, and CodeRabbit re-review with
backoff. Full operating documentation is in
[PR Commander](PR_COMMANDER.md); setup, arming, dry-run verification, and
disable steps are in
[PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

## Manual PR maintenance workflow

`.github/workflows/pr-maintenance.yml` provides a guarded server-side branch-update path for an explicitly selected pull request. It is `workflow_dispatch` only and must remain operator-triggered rather than automatically mutating every open branch when `main` moves.

The workflow may act only on an open pull request from this repository whose base is `main`. It must reject closed pull requests, fork-originated pull requests, and pull requests targeting another base branch. Its branch update must use GitHub's supported pull-request branch-update/rebase operation rather than custom force-push logic.

GitHub Actions may serialize a `type: number` `workflow_dispatch` input as `961.0`. Before calling `gh`, the validation step must accept only a positive whole-number PR identifier (plain digits or a zero-only fractional suffix), strip that suffix to the canonical digits, and publish that validated number as a step output. The rebase and reporting steps must use only the output, never the raw input. Invalid, fractional, zero, negative or nonnumeric values stop before a GitHub CLI lookup. Regression tests execute the validation shell with a mocked `gh` and prove the command receives `961`.

PR maintenance does not grant merge authority. After a successful rebase, normal rules still apply: the branch must satisfy required checks, review-thread resolution, current-head verification, and all other live branch-protection requirements. Conflicts or unsupported server-side updates remain a stop condition for manual resolution in a normal git workspace.

## Autonomous maintenance governance

`AGENTS.md` defines the repository-specific execution contract for autonomous maintenance agents. That contract may make low-risk repairs more action-oriented, but it cannot weaken the repository controls in this document.

Autonomous agents may diagnose, repair, test, publish, and merge bounded work
when the live branch rules permit it and the final head satisfies every
required check, up-to-date requirement, review-thread requirement, ownership
requirement, and merge-readiness condition. The ADR-009 founder-only exception
— since 2026-11-21 citing the founder's blanket authorization instead of a
per-item word — may authorize a protected merge when independent review is
unavailable, but it does not waive technical gates or permit an unrecorded
administrator bypass. A maintenance agent must prefer advancing an existing
overlapping PR over creating a competing implementation.

The following remain PR-only boundaries (a reviewed PR plus the ADR-009 record
is required; agents may merge them when the record is present and the merge
bar passes): new or materially changed database migrations, authentication or
authorization policy changes, RLS redesign, billing or money movement, major
architecture or repository-boundary changes, and new production trust
boundaries. Destructive data operations and production secrets or credential
rotation remain founder-gated — the 2026-11-21 blanket authorization does not
cover them. ADR-009 changes who may complete the merge review in the
solo-maintainer case; it does not silently approve product or operational
decisions that fall outside the blanket authorization. Agents must never
bypass required checks, push directly to `main`, or convert an unverified
result into a pass.

Athena approval/audit hardening is an example of this protected class: even when the implementation is narrow, any change that adds approval-backed tables, changes RLS policies, or tightens operator review boundaries must stop at a reviewable PR with the ADR-009 record; it may then be autonomously merged when the merge bar passes.

This governance model intentionally separates **technical merge evidence** from **product or operational authority**: green CI is necessary for autonomous merge, but it is not sufficient on its own — the PR must also carry the ADR-009 record (citing the 2026-11-21 blanket authorization) when it falls inside a protected category, and the actions the blanket authorization does not cover remain founder-gated.

### Pull-request throughput and deterministic repair

PR speed must come from removing avoidable serial work, not weakening verification. Before expensive local checks or PR creation/update, run:

```bash
npm run pr:preflight -- --base origin/main
```

The preflight reuses the documentation-ownership evaluator to report changed paths, exact required owner docs, any missing docs, and the minimum relevant local app/web verification lanes. `npm run pr:preflight:run -- --base origin/main` fails before expensive verification if required docs are still missing, then runs the scoped local plan. Required GitHub checks remain authoritative regardless of the local plan.

Once a PR exists, use one continuous repair loop:

1. inspect current-head CI plus every unresolved review thread;
2. automatically repair deterministic, scoped findings such as objective documentation drift, formatting, lint/type failures, missing behavioral regression coverage, and low-risk localized correctness issues;
3. for automated-review findings with structured fix instructions, apply the proposed repair directly to the current PR branch, after which the resulting diff and tests must still be inspected;
4. do not auto-apply findings that would change migrations/schema/data, authentication or authorization policy, RLS, billing/money semantics, destructive operations, major architecture/repository boundaries, production trust boundaries, or other protected decisions;
5. prefer tests that execute the real behavior or mocked failure path; source-text assertions are appropriate only when source shape itself is the deliberate repository contract;
6. resolve a review thread only after its fix is present and verified on the current head;
7. rerun failed/relevant checks rather than restarting unrelated successful work when the platform supports it;
8. enable auto-merge when the PR is otherwise safe and leave the protected-branch ruleset as the final merge gate;
9. finish the oldest/highest-value viable PR before opening competing work unless an explicit priority requires otherwise.

PRs should remain surgical. A nearby defect discovered during review should become separate follow-up work when repairing it would materially broaden product semantics, migration scope, authorization, billing behavior, or architecture.

## Reconciliation and duplicate-PR gate

Scheduled and agent-driven implementation must complete the scoped
[Autonomy Reconciliation Preflight](agent-prompts/AUTONOMY_RECONCILIATION.md)
before branch creation. The preflight deepens step 4 of the canonical startup
flow; it does not replace or duplicate that general flow.

New branch creation is prohibited until the task is classified
`NEW_WORK_REQUIRED`. `EXISTING_WORK_FOUND` requires advancing the viable
existing branch or PR wherever technically possible. `NO_ACTION_REQUIRED`
requires an evidence report and no implementation branch.

Substantially overlapping work includes the same bug, acceptance criteria,
files, sprint/task identifier, architecture objective, failing test,
production incident, or documentation requirement. Semantic equivalence
matters; title equality is not required. Before opening a PR, repeat the search
across open, draft, and recently closed PRs. If an open PR already addresses
the objective, update it instead of opening a competitor.

A replacement PR is allowed only when the existing effort is technically
unsalvageable or intentionally superseded. Valid reasons include corrupted or
unrecoverable history, retained secret material, a fundamentally unsafe
approach, branch permissions that prevent continuation, an explicit founder
request, or a rebase that cannot avoid preserving invalid architecture. The
replacement PR must document the reason, link the old PR, close it, avoid a
period with both efforts active, and delete/prune the obsolete branch when
safe.

Named branches in task instructions must be verified. A missing historical
branch is stale task input: inspect `main`, live PRs, and current branches, and
do not recreate it automatically.

## Branch and worktree lifecycle

The executable agent startup and completion sequences are owned only by the [Next Sprint Protocol](agent-prompts/NEXT_SPRINT_PROTOCOL.md). This document owns the repository policy those flows enforce: branch and worktree lifecycle, PR readiness, review, merge, and cleanup. `AGENTS.md`, compatibility checklists, and backend, frontend, docs, or recovery contracts may link to the canonical flows and add lane-specific requirements; they must not duplicate or weaken the general sequence.

For contractor-facing product UI work, `.stitch/DESIGN.md` is the canonical written design contract and companion to the canonical TradeOS Figma master. Contributor and agent instructions may require it for frontend/design changes, but it does not override capability, security, lifecycle, data, or implementation truth. Historical Sites/Figma artifacts are reference material unless reconciled into the canonical master.

Use one clean `main` worktree plus one linked worktree per active mission.

Standard flow:

1. fetch origin;
2. verify exact repository, path, branch, upstream, and clean state;
3. reconcile open/draft/recently closed PRs, branches, commits, and semantic overlap;
4. classify the mission `EXISTING_WORK_FOUND`, `NEW_WORK_REQUIRED`, or `NO_ACTION_REQUIRED`;
5. create one short-lived branch and linked worktree only for `NEW_WORK_REQUIRED`;
6. state allowed paths, forbidden paths, validation, and stop conditions;
7. perform only the approved mission;
8. update required source-of-truth documents in the same branch;
9. run `npm run pr:preflight -- --base origin/main` after the final scope is known, then run the relevant local checks it reports;
10. inspect the complete diff against the correct base;
11. repeat reconciliation, then push normally and open or update one PR with every required default-template section completed;
12. inspect required checks and review threads on the current head, repairing deterministic scoped findings in one continuous loop;
13. enable auto-merge for an otherwise-safe low-risk PR or merge only after review readiness is established;
14. sync `main` and verify the landed content;
15. remove linked worktrees with `git worktree remove`;
16. delete merged or superseded branches when safe;
17. run `git worktree prune`.

Required policy:

- do not develop directly on `main`;
- do not use permanent per-module feature branches;
- do not use plain force push;
- use `--force-with-lease` only when a reviewed rebase requires it and the remote head is verified unchanged;
- do not use `rm -rf` to remove linked worktrees;
- stop on unexpected branch movement or overlapping scope.

## Documentation ownership

For GitHub Actions Node-bootstrap maintenance, upgrading `actions/setup-node` to v7.1.0 must preserve each workflow's existing pinning style: use immutable commit `949feb2413d6458794dcd2491c4babbbce0c15c1` where the action was already SHA-pinned and the `v7.1.0` tag only where the original invocation used a version tag. Keep the explicit job Node versions (20/24), existing workflow triggers, permissions, and protected status-check names unchanged. PR #1341 refreshes `actions/setup-node` from v7.1.0 to v7.2.0 (SHA `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`) across 34 workflow files on 2026-12-07, preserving each workflow's existing pinning style; triggers, permissions, explicit job Node versions, and protected status-check names are unchanged. A version-only automated action bump that touches `.github/workflows/**` is exempt from the owning-documentation requirement (Dec 7, 2026 founder decision, below); any behavior-changing workflow edit must still update the required owning documentation rather than weakening `docs:check` or branch protections.

`docs/DOC_OWNERSHIP.yml` is enforced repository policy.

Exemption semantics (fixed 2026-11-23): an `exemptions:` entry suppresses an ownership rule only when every changed file that triggers the rule is covered by an exemption path; a rule still fires if any triggering file is not exempt. Before this fix the checker computed exemption matches but never applied them, so the mechanism could not exempt anything. A `versionOnlyExemptions:` entry suppresses a rule for a covered file only when that file's diff changes nothing but `uses:` version pins (same action, version differs); detection keys on diff content, not on the PR author, so a Dependabot PR that also changes behavior is not exempt and a human version-only bump is. SHA-pinned actions, branch pins, new or deleted files, and any non-`uses:` line are never version-only. Suppressed rules and version-only files are listed in the `docs:check` report.

Version-only Dependabot workflow-bump rule (decided 2026-12-07, founder word, option (a), Forge's recommendation): version-only Dependabot bumps to `.github/workflows/**` no longer require the three owning-doc updates (`docs/README.md`, `docs/REPOSITORY_GOVERNANCE.md`, `docs/ENGINEERING_COMMAND_CENTER.md`); any behavior-changing workflow edit still does. History: PR #1056 (Nov 23, 2026, `actions/dependency-review-action` 5.0.0→5.0.1) failed Docs consistency because the workflows rule then demanded the owning docs for any workflow change; options (a) exempt version-only bumps vs (b) keep the rule and update the docs per bump were put to the founder Nov 23 and left unanswered, and the run took (b) for #1056 (merged `50fc1a57`) and said so — (a) stayed open as a governance decision. Fresh evidence it still bit: #1341 (Dec 7, 2026, setup-node 7.1.0→7.2.0) touched 34 workflow files plus the same three docs, and #1280's one-line workflow heap flag failed `docs:check` until the same three docs were updated. The exemption is narrow by construction: it keys on the change content, so it can never waive the requirement for a behavior change, and it does not bypass the Docs consistency job itself, which still runs and evaluates every PR.

When a changed file triggers an ownership requirement, the owning document must be included and updated meaningfully in the same PR. Do not add an empty or cosmetic edit merely to satisfy the checker.

Changes to `docs/DOC_OWNERSHIP.yml` itself must include this file (`docs/REPOSITORY_GOVERNANCE.md`, which defines the enforced policy) and `docs/README.md` (the docs entrypoint), not only `docs/ENGINEERING_COMMAND_CENTER.md` — a PR that only touches `DOC_OWNERSHIP.yml` and the Command Center can otherwise change enforced ownership rules without the document that describes them to contributors ever being reviewed.

Bible-touch rule (decided 2026-11-21, founder word): routine corrections to the sprint queue (`docs/SPRINT_BACKLOG.md`) or the autonomous startup protocol (`docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`) no longer require `docs/TRADEOS_BIBLE.md` to change in the same PR. The rule previously forced a Bible touch on every planning-doc correction, which blocked verified staleness fixes (PRs #1010, #1015) whose briefs forbade Bible edits. A Bible edit still requires the backlog, Command Center, and handoff to be updated alongside it. This changes the enforcement in `docs/DOC_OWNERSHIP.yml` only; the Bible remains the top of the authority hierarchy in `AGENTS.md`, and the Bible itself still defines doctrine.

Ownership is not limited to `app/**` and `web/**`. A package-level data corpus can be its own owning subject with its own README as the canonical entry point, rather than requiring a `docs/modules/*.md` file for every change. `packages/knowledge-engine/README.md` is the first instance of this pattern: it owns the package's canonical-path, provenance, and cleanup-history documentation, separate from `app/modules/knowledge-runtime/README.md`, which owns the live API consumer's documentation.

The Bible does not replace:

- `CURRENT_STATE.md` for verified implementation truth;
- `SPRINT_BACKLOG.md` for executable work;
- `SESSION_HANDOFF.md` for current continuity;
- module docs for detailed implementation contracts;
- accepted ADRs for active architectural rationale;
- research docs for supporting evidence.

## Nightly repository health workflow

`.github/workflows/nightly-repository-health.yml` is a diagnostic maintenance workflow, not a merge-time authority. It may run on schedule or by manual dispatch to re-check drift-sensitive repository health with read-only repository permissions. It must not deploy, mutate production data, weaken required pull-request checks, or automatically convert a nightly failure into repository changes. Any repair prompted by the nightly signal follows the normal reconciliation, PR, verification, and merge controls in this document.

## Preview smoke check workflow

`.github/workflows/preview-smoke-check.yml` is a diagnostic, non-blocking workflow, not a merge-time authority — it is not part of the required-check set. It runs `web/scripts/preview-smoke-check.mjs` against a live Vercel Preview deployment (and, when a backend URL is supplied, the shared staging backend) to catch staging-isolation regressions early; see `docs/DEPLOYMENT_GUIDE.md`'s "Environment architecture" section for the full staging setup this checks against. It has two triggers: `workflow_dispatch` (always reliable, run manually against any known Preview URL) and `deployment_status` (best-effort automatic trigger, filtered to the frontend project's successful Preview deployments). The `deployment_status` filter has not been confirmed against a live event in this repository — if it does not fire as expected, use `workflow_dispatch` rather than loosening the filter blindly. The workflow has read-only repository contents access and only makes outbound HTTP requests to the URLs it is given; it does not deploy, mutate data, or touch Production.

## Preview DATABASE_URL drift detector workflow

`.github/workflows/preview-database-url-drift.yml` is a read-only diagnostic workflow, not a merge-time authority — it is not part of the required-check set. It catches the failure mode from #945, where a stale Preview `DATABASE_URL` made API previews answer `not_ready` on a database error with nothing detecting it until acceptance: on a daily schedule, on `deployment_status`, or on manual dispatch, it GETs `/ready` on the staging API alias and on the latest READY Preview deployments of the API project (plus, on `deployment_status`, the deployment that just succeeded), and compares each deployment's effective database project ref (`checks.database.projectRef`, parsed from its `DATABASE_URL` by `resolveDatabaseProjectRef()` — if `DATABASE_URL` is unset the ref falls back to `SUPABASE_URL`, so a matching ref confirms the deployment's data plane, not that `DATABASE_URL` itself is set) against the canonical staging ref `qfbgdkbamfaasmtjfyru`. On any mismatch — including an unreachable or `not_ready` endpoint, or an unparseable ref — it opens or updates exactly one GitHub issue, deduped by title, carrying the deployment, the expected ref, and the observed `/ready` output. Drift issues are opened unlabeled: the `type:bug`/`area:backend` labels do not exist as GitHub labels in this repo, and the first live dry run (run 44978646509) failed on `gh issue create --label` for that reason. It never reads, logs, or changes any env var value, never deploys, and never touches production or staging data. Permissions are minimal (`contents: read`, `issues: write`). Runs in its concurrency group cancel in progress: a newer deployment's check supersedes an older one's, and the daily schedule still sweeps the latest READY Preview deployments. The `deployment_status` filter shares the preview-smoke-check limitation (not yet confirmed against a live event in this repository); the schedule and dispatch paths are the reliable ones.

## Storage bucket/policy verification workflow

`.github/workflows/storage-bucket-policy-verify.yml` is a read-only diagnostic workflow, not a merge-time authority — it is not part of the required-check set, and it is deliberately not wired into the `/ready` contract. It exists because the Dec 19, 2026 bug-class audit (finding 3) found the `project-files` bucket's existence, `public=false`, and zero Storage RLS policies were dashboard-only state nothing in the repo created or asserted: a dashboard change could silently expose every project file and no deploy would notice. Nightly (08:07 UTC) and on dispatch, `scripts/storage-bucket-policy-verify.mjs` runs one read-only SELECT (`default_transaction_read_only=on`) against `storage.buckets`, `pg_policies` (schemaname `storage`), and `pg_class` RLS flags, asserting the declared state separately per target: exactly one bucket (`project-files`), private, RLS enabled on `storage.objects`/`storage.buckets`, zero Storage policies. It also asserts the env split-brain surface (finding 10) for any `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` / `SUPABASE_STORAGE_BUCKET_PUBLIC` GitHub variables — presence and match/mismatch only, values never printed; Vercel env values are not readable from Actions, code defaults (`?? "project-files"`, fail-closed public parsing) are pinned by `scripts/__tests__/storage-bucket-policy-verify.test.mjs`, and removing the env override entirely is Step 5 hardening input. The database URL's project identity is verified (direct host or pooler username ref) before connecting, credentials reach `psql` via `PG*` environment only, and absent secrets, unverifiable identity, or a failed query fail BLOCKED (exit 2) — a skip is never a pass; a verified mismatch fails with a `surface | expected | actual` diff. Staging uses the existing staging-environment secret `STAGING_DATABASE_ADMIN_URL`. Production on dispatch (`include_production=true`) uses the existing production-environment secret `DATABASE_ADMIN_URL` behind the owner's environment approval. Scheduled production cannot use that environment (owner approval per run), so it reads a repo-level secret `PRODUCTION_STORAGE_VERIFY_DATABASE_URL` holding a least-privilege read-only role (`tradeos_storage_verify_reader`: SELECT on `storage.buckets` only, BYPASSRLS so the zero-policy RLS shape still returns the inventory, read-only transaction default). Provisioning/rotation is the secret-rotation extension below (#1477): a staging rehearsal job creates, proves, and drops the role storing nothing, and the production job — declaring `environment: production`, so Billy's approval click gates the one provisioning run — creates/rotates the role, proves it over the session pooler, and stores the repo secret. Until that click, the scheduled production job fails BLOCKED nightly by design and production storage state is not verified on schedule. Permissions are minimal (`contents: read`); it never writes data, changes env vars, or deploys.

## Storage policy-matrix probe workflows (Suite B)

`.github/workflows/storage-policy-matrix-local.yml` and `.github/workflows/storage-policy-matrix-staging-probe.yml` run the shared Suite B probe (`scripts/storage-policy-matrix-probe.mjs`, audit Sweep 5) against the Storage/PostgREST plane the read-only verifier above can only inventory: exactly one private `project-files` bucket, zero Storage policies, anon and authenticated denied download/list/upload/overwrite/delete, service role allowed, synthetic `policy-matrix/<run-id>/` objects and a synthetic `policy-matrix+<run-id>@example.com` authenticated user deleted and verified gone by the probe itself. The local lane boots a disposable Supabase stack on PRs touching storage code or migrations (creating the declared bucket; app migrations are not applied — Suite A rehearses them — and a guard fails closed if a migration ever references the storage schema). The staging probe runs nightly plus on dispatch in the `staging` environment with the staging project ref pinned in the probe and production refused; it is BLOCKED (fail-closed, naming the secret) until the owner provisions `STAGING_SUPABASE_ANON_KEY` and `STAGING_SUPABASE_SERVICE_ROLE_KEY` in the GitHub staging environment. Neither workflow deploys, touches production, or prints secret values; the staging probe's only writes are its own synthetic objects/user, which it deletes. Neither is a required check or wired into `/ready` until the founder promotes them after a green staging run.

## Email outbox dispatch workflow (S074 cadence)

`.github/workflows/email-outbox-dispatch.yml` provides the S074 retry cadence Billy decided on 2026-12-19 16:00 EST (Forge recommendation): every 10 minutes (`*/10 * * * *`) it calls `GET /api/cron/email-outbox-dispatch` on the production API (`api.404tradeos.com`; manual dispatch can target staging) with the `CRON_SECRET` bearer, so a password-reset outbox row whose immediate after-response dispatch fails is retried inside its 30-minute link TTL. Vercel Hobby legacy Cron Jobs are limited to once per day (a more frequent `app/vercel.json` expression fails the deployment), so the daily `0 12 * * *` Vercel Cron entry remains the platform backstop and this workflow is the frequent retry path. It requires the repo-level GitHub secret `CRON_SECRET` holding the same value Billy configured in Vercel — agents never create, read, or handle the value (names-only checks only). Until Billy places it, scheduled runs record BLOCKED in the run summary with a warning annotation and exit 0 (not 144 failing runs a day, and never reported as a successful dispatch); the daily backstop and immediate dispatch are unaffected. Permissions are `contents: read` only; the endpoint response carries counts only and is printed verbatim. It is not a merge-time authority and never touches data directly — all dispatch transitions run server-side through the `tradeos_private` SECURITY DEFINER functions.

## Secret rotation workflow (CI-generated)

Knowledge publishing (`knowledge-import.yml`) may run `mode=batch-all` (Billy, 2026-12-24): all approved manifests in order in one job under one production-environment approval, digests pinned from committed `digests.json`, runtime-visibility preflight before publishing, fail-stop on first failure; single-manifest mode remains available. Batch membership is the explicit allowlist in `knowledge-manifests/batch-registry.json` (currently doe/indiana/archive/manufacturer, 38 manifests) — never auto-discovery: a future batch joins the one approval only by deliberate registration in the PR committing its manifests, held directories are excluded there with a reason, and a manifest directory neither registered nor excluded fail-stops the listing before anything publishes (`node scripts/knowledge-import-batch-list.mjs --dry-run` previews the plan offline).

`.github/workflows/secret-rotation.yml` (Billy, 2026-12-20) generates allowlisted machine secrets inside GitHub Actions and places them via API so no agent or human sees the value. Allowlist: `EMAIL_OUTBOX_SEALING_KEY` (Vercel-only, staging/production rotated separately, canonical base64 of 32 bytes), `CRON_SECRET` (may sync the same value to Vercel + GitHub repo secret for production; the staging value syncs only to the GitHub `staging` environment secret via target `vercel-preview-staging+github-staging-env` — preflight dummy environment-secret write/delete before rotating, repo-secret sync refused — for the dispatch-only Athena staging test-alert caller `.github/workflows/athena-staging-test-alert.yml`, whose `?test=true` route mode is gated to non-production deployments and writes no alert row), `PRODUCTION_STORAGE_VERIFY_DATABASE_URL` (#1477: hex password; separate jobs running `scripts/storage-verify-reader-provision.mjs` — staging rehearsal declaring `environment: staging` creates/proves/drops `tradeos_storage_verify_reader` and stores nothing with `GITHUBPAT_TOKEN` unmapped, production declaring `environment: production` so Billy's approval click gates provisioning, then stores the pooler URL as the repo secret after privilege audit + inventory proof + write-denial probes; the generic job refuses this secret), and `ABC_CATALOG_READ_DATABASE_URL` (Billy, 2026-12-20, #1331: hex password, `ALTER ROLE tradeos_abc_catalog_reader` via the Layerbase API key Billy placed as the `abc-sandbox` environment secret `LAYERBASETOKENS` (separate job declaring that environment; API server/UUID discovered or supplied as `LAYERBASE_API_URL`/`LAYERBASE_DATABASE_ID` repo variables), pooler sync, `psql` verify-full proof as the reader, then stored as the `abc-sandbox` environment secret; the job never declares that environment). and `KNOWLEDGE_IMPORTER_DATABASE_URL` (Billy, 2026-12-23: hex password; separate jobs running `scripts/knowledge-importer-provision.mjs` declaring `environment: staging` / `environment: production` — production gated by Billy's approval click — running the governed joint runtime+importer provisioning SQL as admin with passwords on psql stdin, auditing privileges fail-closed (importer SELECT/INSERT/UPDATE on `knowledge_document_passage` only, runtime DML denied, ingestion SELECT policy bound to the importer), proving the importer over the session pooler, then storing the URL as that environment's secret; the generic job refuses this secret). Publishing approved knowledge manifests is `.github/workflows/knowledge-import.yml (runtime visibility probed by connecting as tradeos_app; admin SET ROLE is denied)`: dispatch from `main` only, committed gzipped manifests under `knowledge-manifests/` with pinned digests, target-environment secrets only, staging acceptance PASS before production, and every production publish behind Billy's environment approval. Dispatch is `workflow_dispatch` from `main` only, requires a `ROTATE_<secret_name>` confirmation, holds `contents: read` only, checks out nothing, and fails closed when `VERCELTOKEN`, `GITHUBPAT_TOKEN`, or (for the Layerbase target) `LAYERBASETOKENS` is absent or the API server/database UUID cannot be resolved — Billy places those two tokens once and rotates them manually; agents never handle token or generated values (names-only verification, masked in-job, never in argv/logs/summaries/artifacts). Extending the allowlist requires a PR. Human passwords remain Billy's hard gate. Procedure: `docs/SECRET_ROTATION_RUNBOOK.md`. Vercel upsert confirmation is the re-listed entry's `updatedAt` advancing (response shape varies; run 50686660075).

## Beta evidence workflow

`.github/workflows/beta-evidence.yml` is an operator-triggered release-evidence workflow, not a merge-time authority — it is not part of the required-check set. It captures the authenticated contractor workflow against an approved non-production release-candidate deployment at 1440, 1024, 768, and 390 pixels and retains validated artifacts for 30 days. It runs in one of two dispatch modes: `preflight`, which verifies configuration, guards, and credential availability and reports readiness without capturing evidence or claiming a PASS; and `full`, which captures real evidence and therefore creates records in the release-candidate tenant. Full runs default to the established `canonical` scenario. The opt-in `s052` scenario adds Customer → ServiceAddress → Project certification with dedicated synthetic admin/inactive identities, exact SHA correlation, responsive owner/admin evidence, and required foreign Customer/Project denials. The opt-in `s053` scenario adds review-first Athena generation/apply/persistence/pricing assertions. The opt-in `s056` scenario adds project-to-job scheduling/dispatch certification with a dedicated synthetic technician identity, exact SHA correlation, conflict/reschedule/dispatch proof, and required foreign-job denials. The opt-in `s057` scenario adds mobile field execution certification reusing the S056 technician/foreign-job fixtures and secret names, with exact SHA correlation, assigned-only Field visibility at 390/768, lifecycle success/refusal, note, retry-safety, audit, and role-separation proof, and required foreign-job field-action/note denials. The opt-in `s054` scenario adds proposal/customer-acceptance certification with exact SHA correlation, cent-exact estimate-to-proposal transfer, portal accept/decline on separate proposals, second-terminal-action refusal, audit attribution, contractor refresh, required foreign-proposal denials, and a validator assertion that no downstream contract/invoice was created. The opt-in `s066` scenario adds mobile job action workspace certification reusing the S056 technician/foreign-job fixtures, with exact SHA correlation, Project Job row → `/field?job=<id>` proof at 390/768 (1440/1024 captured), refresh/repeated-parameter normalization, and unassigned/foreign/archived non-actionability. The opt-in `s067` scenario adds scheduling and visit continuity certification over the S056 dispatch chain, with conflict-preview and conflicting schedule/reschedule 409 refusal, linked Site Visit `jobId` forwarding and history labelling, Project-only preservation, invalid-context warning, and foreign-job/technician visit-create denial. The opt-in `s064` scenario adds embedded assembly picker certification with exact SHA correlation, installed-assembly search/preview/quantity/explicit-add/provenance/totals/reload proof at all four widths, setup-required starter guidance without invented pricing, and foreign-estimate denial with owner positive control. The opt-in `s065` scenario adds project planning and quantity-takeoff certification reusing the S056 technician and foreign project/owner fixtures, with exact SHA correlation, server-recomputed quantity/formula proof, revision immutability, draft-apply refusal, reviewed Estimate Engine apply with sourceKey provenance, reload proof at all four widths, and technician/portal/foreign-project denial. The opt-in `s076` scenario adds staging-only SLO/error-budget instrumentation certification with exact SHA correlation, the exact `/ready` `slo` registry/dependency/threshold contract, leakage-negative summary shape, and authenticated/unauthenticated journey probes against the synthetic TEST Org; signal emission and threshold evaluation are recorded exact as not HTTP-observable and must not be read as directly observed. The opt-in `s077` scenario adds staging-only retry/dead-letter operator-controls certification with exact SHA correlation, redacted inspect, seeded synthetic invite/portal email legs, password-reset invisibility, technician 403 and foreign-tenant denial, and the operations page at four widths against the synthetic TEST Org (existing S056 technician + foreign-owner fixtures, no new secret; operator mutations must be enabled on staging); audit rows, flag-off 404, and any unseedable leg are recorded exact as gaps and must not be read as directly observed. The opt-in `s081` scenario adds staging-only persisted organization pricing-policy certification with exact SHA correlation against the synthetic TEST Org (existing S056 technician + foreign-owner fixtures, no new secret): create/activate, one-active invariant, suggestion-source switch, explicit apply with snapshot, policy-change immutability of existing estimates, rollback-as-new-version, future-dated effective-date resolution, technician/foreign/unauthenticated denial, and audit presence, restoring the pre-run governing policy at the end; legacy-switch, finalized-estimate, and prior-suggestion-restore legs that cannot be observed are recorded exact as gaps. The opt-in `s061` scenario adds Today page structural certification with exact SHA correlation, seeded Needs You/Today's Work/Coming up records, no-duplicate-region and truthful-diagnostics proof, and foreign-project denial with owner positive control (S060 prerequisite DONE; DONE waits its own retained evidence). The opt-in `s062` scenario adds Universal Create continuity certification with Estimate-first menu/href proof, scope/customer/job continuity, intent-queue and Project-context destinations, technician refusal, and foreign-project denial (S058 prerequisite DONE; DONE waits its own retained evidence, dispatched after `s063`). The opt-in `s063` scenario adds CRM pipeline certification with follow-up ownership disclosure, whole-dollar sent-proposal amount, >5-per-lane reachability on desktop/mobile, awarded Project link, and foreign-project denial. The opt-in `s094` scenario adds staging-only critical workflow performance-budget certification with exact SHA correlation against the synthetic TEST Org (smoke-org pin only, no new secret): the exact `/ready` `slo.performanceBudgets` registry (per-journey p50/p95 budgets anchored to the S076 p95 values, Costbook cold/warm/concurrent and rendered loading budgets, sample floors, named regression owners, explicit failure thresholds), authenticated journey/Costbook/rendered sampling with raw samples retained, forced-breach and below-floor fixtures failing closed (`no_data` below floor, never a pass), and the unseedable instance-cold leg recorded exact as a gap. The opt-in `s102` scenario adds staging-only deposit + payment-schedule certification with exact SHA correlation against the synthetic TEST Org (existing S056 technician + foreign-owner fixtures, no new secret): negative-schedule refusal with no partial write, cent-exact percent/fixed/remainder authoring, frozen send/acceptance billing plan, deposit-due and fixed-date read-time visibility, portal rounded whole dollars, milestone bill/partial/paid transitions, accepted-terms immutability, contract snapshot exactness, and technician/foreign/portal/unauthenticated denial; payment-splitting, fixed-date cron sweep, contract-PDF schedule section, and direct-RLS-probe legs are recorded exact as gaps and must not be read as directly observed. The opt-in `s097` scenario adds staging-only customer portal beta evidence with exact SHA correlation against the synthetic TEST Org (existing S056 technician + foreign-owner fixtures, no new secret): issuance exact contract with 7-day expiry, browser redemption and session scope, portal proposal accept/decline decisions, contract signature with sign-replay refusal, invoice view/payment handoff (viewed marking, cent-exact balance, PDF, 1440/390 rendered page), replay and revoke-before/after-redemption denial, technician 403 and unauthenticated 401, and cross-tenant denial against run-seeded foreign proposal/contract/invoice records positive-control verified in the foreign tenant; delivery dispatch and access-token/session expiry passage are recorded exact as gaps and must not be read as directly observed, and the raw access token never reaches any artifact. The opt-in `s058` scenario adds invoice/payment vertical certification with exact SHA correlation, readiness refusals, cent-exact sell-price/tax transfer at the API (whole-dollar rendered UI), partial/full payment to zero balance, derived overdue, voiding with terminal exclusions, concurrent-final-payment and overpayment refusal, permission failures, staff/customer presentation, and required foreign-invoice denials (run-created foreign synthetic, positive-control verified; no new secret). The opt-in `s055` scenario adds contract signature vertical certification with exact SHA correlation, creation refusals, cent-exact amount/scope/terms freeze (cent-rendered contract pages), portal signature attribution, terminal-refusal and concurrent sign/void fail-closed, audit history, signed/voided PDF truth, permission failures, session-scope and required foreign-contract denials (run-created foreign synthetic, positive-control verified; no new secret), with no customer-decline/contract-expiry claim and ADR-007 bounding legal copy. The opt-in `s060` scenario adds Today command board live-data certification reusing the S056 technician/foreign-job fixtures, with exact SHA correlation, baseline-relative count agreement, canonical destinations, mutation refresh, truthful empty/filter states, technician field presentation, and required foreign-job denials; independent source failure and the stale-proposal positive leg are recorded as exact gaps, never asserted around. All preserve the same non-production, credential, tenant, and artifact guards.

The workflow holds read-only repository contents permission, is serialized through the `tradeos-beta-evidence` concurrency group so two runs cannot corrupt shared smoke data, and carries no `continue-on-error` on any release-critical step. It fail-closes before doing anything destructive: production hosts, the Production alias, and `-git-main-` previews are refused outright; environment identity must be explicitly declared and self-consistent; and a mutating run additionally requires a Supabase project ref proving the release-candidate deployment does not share the production database. Authenticated session state is generated at runtime, written outside the working tree, deleted in an `always()` step, and never uploaded; the evidence bundle is scanned for credential material before publication. See [testing/BETA_EVIDENCE.md](testing/BETA_EVIDENCE.md) for the full contract and acceptance criteria.

Beta evidence is UNVERIFIED until a `full` run passes. Neither this document nor the workflow's existence is evidence of live runtime behavior.

## S059 browser evidence workflow

`.github/workflows/s059-browser-evidence.yml` is an operator-triggered
release-evidence workflow, not a merge-time authority — it is not part of the
required-check set. It certifies the ADR-010 magic-link customer portal
against an approved non-production deployment at 1440, 1024, 768, and 390
pixels: staff issuance (UI preferred, authenticated API fallback), single-use
redemption, customer-scoped portal reads, contract signing with a synthetic
signer name, and the negative security matrix (replay, revoked-before and
revoked-after redemption, malformed, cross-customer, cross-tenant,
unauthenticated, wrong-role, draft exclusion, cross-origin). Fixtures
(synthetic customers A/B, project, non-draft proposal/invoice, pending
contract, draft proposal/invoice) are created at run time in the sanitized
TEST Org through the shipped staff API; cleanup revokes every token the run
created and deletes nothing else. Deployment identity is proven before capture
through the Vercel API (READY + deployed SHA) plus the API deployment's
`/health` SHA and `/ready` data-plane project ref — it deliberately does not
reuse S027's Vercel env-inventory assertion, which fails on current
Preview/staging env metadata. Tokens exist only in process memory; staff and
customer browser contexts never share storage state; trace/video/HAR are off;
screenshots start only after the clean `/access/confirm` URL loads; the
credential scan (S027/Beta grep plus the portal cookie names and
`x-tradeos-portal-session`) gates artifact upload, and the artifact is
retained 30 days. The job runs in the protected `staging` GitHub
Environment (branch policy main/staging, no reviewer gate) solely so the
opt-in `attempt_expired_fixtures` input can provision B6/E4 expired
fixture rows in-process against the verified staging database identity
and delete them in cleanup; raw token/session values are generated in
the runner process, only SHA-256 digests are inserted, and nothing raw
transits workflow inputs, logs, or artifacts. Without that input B6/E4
are recorded BLOCKED (fail-closed); the substitute is live-PostgreSQL
expiry evidence in `app/tests/s059.portal.integration.ts`. The A4
wrong-role probe binds the synthetic S052 inactive-member identity; the
operator records its prior state, temporarily enables
`public.users.is_active` and activates its TEST Org technician
membership for the dispatch window, and restores both afterward, and
the script verifies the
active role before attempting issuance (NOT-APPLICABLE, no mutation, if
the role holds `documents.manage`). See
[testing/S059_CUSTOMER_PORTAL_EVIDENCE.md](testing/S059_CUSTOMER_PORTAL_EVIDENCE.md)
for the capture contract and
[architecture/S059_CERTIFICATION_EVIDENCE.md](architecture/S059_CERTIFICATION_EVIDENCE.md)
for the certification step list, the staging-vs-main portal diff (staging
`7c428acd` lacks main's #1001 session-hash scoping and #937 proposal
redaction), and the run record. This tooling does not change product behavior
or complete S059 until a full exact-SHA non-production run passes with
retained artifacts.

## S068 browser evidence workflow

`.github/workflows/s068-browser-evidence.yml` is an operator-triggered
release-evidence workflow, not a merge-time authority — it is not part of the
required-check set. It certifies the change-order customer workflow against
an approved non-production deployment at 1440, 1024, 768, and 390 pixels:
staff draft creation, priced line-item entry, approve and reject through the
project workspace with attributable `change_order.approved` /
`change_order.rejected` activity records, and the negative matrix
(re-approve, re-reject, draft edit after decision, wrong-role, cross-tenant,
unauthenticated, unknown ids, absent portal endpoint). Fixtures (synthetic
customer, project, and change orders) are created at run time in the
sanitized TEST Org through the shipped staff UI with an authenticated API
fallback that re-reads live state first; nothing is deleted. Deployment
identity is proven before capture through the Vercel API (READY + deployed
SHA) plus the API deployment's `/health` SHA and `/ready` data-plane
project ref. Bearer and session material is never written to disk, logs, or
`report.json`; the credential scan gates artifact upload, and the artifact is
retained 30 days. The wrong-role probe runs only when a low-permission staff
identity is provisioned (owner: Billy) and the cross-tenant probe only when
a foreign change-order id is supplied; both record BLOCKED otherwise and
never pass or fail the run. Customer portal approve/reject is BLOCKED by
design (ADR-010 limits customer-originated writes to signing pending
contracts) and is not attempted; the script proves the endpoint's absence
instead. The substitute for the blocked probes is live-PostgreSQL
decision/audit evidence in `app/tests/s068.change-orders.integration.ts`.
See [testing/S068_CHANGE_ORDER_EVIDENCE.md](testing/S068_CHANGE_ORDER_EVIDENCE.md)
for the capture contract and
[architecture/S068_CERTIFICATION_EVIDENCE.md](architecture/S068_CERTIFICATION_EVIDENCE.md)
for the certification step list and the run record. This tooling does not
change product behavior or complete S068 until a full exact-SHA
non-production run passes with retained artifacts.

## S069 browser evidence workflow

`.github/workflows/s069-browser-evidence.yml` is an operator-triggered
release-evidence workflow, not a merge-time authority — it is not part of the
required-check set. It certifies the closeout and warranty workspace against
an approved non-production deployment at 1440, 1024, 768, and 390 pixels:
fixtures in the sanitized TEST Org, job completion as API setup through
staffProxy (not a staff-UI journey — the capture script drives fixture
creation and job completion through authenticated staffProxy calls, and
certifies the closeout UI from the closeout tab onward), closeout creation, punch create/assign/resolve/verify, warranty
recording of the staff-supplied warranty coverage text, mark-ready and handoff with
attributable `punch_item.created` / `punch_item.resolved` /
`punch_item.verified` / `project_closeout.created` /
`project_closeout.ready` / `project_closeout.handed_off` /
`warranty_record.created` activity records, the read-only customer portal
handoff view, and the negative matrix (mark-ready after handoff, handoff
before ready, verify of an open punch, resolve of a verified punch, second
closeout, wrong-role, cross-tenant, unauthenticated, unknown ids, portal
document POST). Fixtures (synthetic customer, project, proposal, contract,
invoice, and job) are created at run time in the sanitized TEST Org through
authenticated staffProxy API calls; nothing is deleted. Deployment identity is proven before
capture through the Vercel API (READY + deployed SHA) plus the API
deployment's `/health` SHA and `/ready` data-plane project ref. Bearer and
session material is never written to disk, logs, or `report.json`; the
credential scan gates artifact upload, and the artifact is retained 30 days.
The technician-session punch resolve runs only when a technician sign-in is
provisioned (owner: Billy) — owner resolve is the certified path — and the
wrong-role probe runs only when a low-permission staff identity is
provisioned and the cross-tenant probe only when a foreign project id is
supplied; each records BLOCKED otherwise and never passes or fails the run.
Job dispatch needs an active technician member in the TEST Org. The
substitute for the blocked probes is live-PostgreSQL carve-out and audit
evidence in `app/tests/rls.integration.ts` and
`app/tests/s069.closeout.integration.ts`. See
[testing/S069_CLOSEOUT_WARRANTY_EVIDENCE.md](testing/S069_CLOSEOUT_WARRANTY_EVIDENCE.md)
for the capture contract and
[architecture/S069_CLOSEOUT_WARRANTY_EVIDENCE.md](architecture/S069_CLOSEOUT_WARRANTY_EVIDENCE.md)
for the certification step list and the run record. This tooling does not
change product behavior or complete S069 until a full exact-SHA
non-production run passes with retained artifacts.

## Staging orchestrator workflow

`.github/workflows/staging-orchestrator.yml` is the single authoritative staging run. It triggers on a push to `staging` or a manual dispatch of the current staging head, and it runs, in order: record the approved SHA (which must equal the staging head); verify the committed migration manifest matches the tracked Prisma migration folders; run a read-only staging database preflight (invoice-expand guard, legacy-cost preflight, shared manifest-vs-ledger comparison, app-role existence, Team & Time RLS state); wait for both Vercel Git deployments of that SHA to reach READY and capture their immutable deployment IDs and URLs; verify runtime identity (backend `/health` commitSha and `/ready` on both the deployment URL and the staging branch alias, frontend reachability on both); re-verify the staging head immediately before evidence; capture canonical beta evidence through a reusable-workflow call to `beta-evidence.yml`; and publish one PASS/FAIL verdict naming the first failing dependency and its exact repair, plus a run manifest artifact (90-day retention).

Gate split: only the database preflight uses the reviewer-gated `staging` GitHub Environment, because the staging database credential lives there; it fails closed with the exact owner action when the staging secrets are unset. Evidence jobs use no environment. No migration-apply job is included: `deploy-staging-migrations.yml` remains the only migration path, and the preflight performs reads only — it never stamps a migration as applied. Beta-evidence SHA correlation is deliberately not required by the orchestrator: the staging path of `resolve-rc-target.mjs` no longer consults the `BETA_RC_DEPLOYMENT_SHA` repository variable at all — it is set but updated only out-of-band (no workflow sets it), so requiring it failed every staging push whose promotion lagged the variable. Web SHA proof comes from live correlation (the deployment's own `/api/staging-runtime-identity`, failing closed on any mismatch) plus Vercel deployment metadata filtered to the staging ref plus the staging branch alias plus the head guard; the wait job additionally polls each staging alias until its live identity reports the approved SHA, and the runtime job re-proves the frontend alias identity (not reachability only) before evidence, while backend alias identity is proven by `/health` commitSha.

Staging branch policy: `staging` is fast-forwarded from approved SHAs only and takes no direct commits. The diverged pre-2026-10-27 staging line is preserved at branch `archive/staging-20261005`. The Vercel ignore scripts (`app/vercel-ignore-build.sh`, `web/vercel-ignore-build.sh`) unconditionally proceed on the `staging` branch so one staging push builds both apps at one SHA; ordinary PR previews keep path-filtered behavior. Vercel deployment polling is degraded until a team-scoped token exists: with a missing or personal-scope token the wait job fails closed naming the authorization repair instead of passing silently. The orchestrator's existence is not evidence of a live passing run; a merged orchestrator still needs staging secrets, team-scoped Vercel access, and provisioned beta identities before its first full PASS.

## RC beta Vercel repair workflow

`.github/workflows/repair-rc-beta-vercel.yml` is manual-only and requires the exact `CLEANUP_RC` confirmation. It targets only the current TradeOS RC beta frontend/backend Preview deployments, updates branch-scoped Preview `BACKEND_API_URL`, `EMAIL_FROM`, and `APP_BASE_URL`, then redeploys those deployments. It must not be used for Production changes, database changes, or `RESEND_API_KEY` rotation. Its completion proves configuration/deployment actions only; authenticated reset-email smoke is still required to prove delivery.

`.github/workflows/repair-staging-supabase-auth.yml` is manual-only and requires the exact `REPAIR_STAGING_AUTH` confirmation. It fixes the backend project, `staging` branch, Preview environment, and dedicated staging Supabase/data plane; provisions or reuses exactly one managed encrypted `TRADEOS_STAGING_FIXTURE_SECRET` scoped to that branch; masks the secret in Actions; and refuses operator-owned conflicting values. The repair always creates a fresh Preview from the captured staging Git SHA with the build-skip optimization disabled, then checks the immutable hostname for matching runtime SHA, database/schema readiness, invalid Supabase-token rejection, and successful access to the dedicated synthetic fixture through the secret-gated identity. It may not target Production, copy Production secrets, accept an operator-selected deployment target/value, expose fixture-secret material, or weaken tenant/RLS checks.

## Production migration history reconciliation

Normal production schema rollout uses the protected migration deployment process, not ad hoc SQL.

The temporary `.github/workflows/reconcile-production-migration.yml` workflow exists only to mark `20260728120000_add_settings_asset_uploads` as already applied after production schema equivalence has been verified. It is `workflow_dispatch` only, uses the `production` Environment approval gate, shares the production migration concurrency group, scopes `DATABASE_ADMIN_URL` to the Prisma steps as `DATABASE_URL`, runs only `prisma migrate resolve --applied` followed by diagnostic `prisma migrate status`, and must not run `prisma migrate deploy` or alter schema objects, policies, or buckets.

PR #30 has landed, but the temporary reconciliation workflow still materializes only `app/prisma/migrations/20260728120000_add_settings_asset_uploads/migration.sql` from its pinned `refs/pull/30/head` source. It must fail closed if the ref, path, or pinned SHA-256 checksum cannot be verified, and it must not execute code from the fetched pull-request ref. `prisma migrate resolve --applied` remains a hard-fail step. `prisma migrate status` is diagnostic and non-blocking because known earlier pending migrations can return a nonzero status after the target history row has been recorded.

CI schema validation and migration rehearsal must remain isolated from production. Pull-request verification may exercise the tracked migration path against a disposable database but must never use production credentials, apply pull-request migrations to production, or mutate production migration history.

The `.github/workflows/s036-index-evidence.yml` workflow is a supplemental,
pull-request-scoped evidence lane for the S036 index candidate. It uses a
disposable PostgreSQL service and an isolated synthetic schema, applies the
tracked migration unmodified, captures redacted before/after planner output,
records index size and controlled write observations, rehearses rollback, and
uploads the generated artifact for review. The companion
`app/scripts/s036-index-evidence.sh` cleans up the synthetic schema on exit.
This lane must never use production credentials or data and does not by itself
authorize production application, merge, or an S036 completion claim.

## Session continuity

Every contributor uses the [Canonical Startup Flow](agent-prompts/NEXT_SPRINT_PROTOCOL.md#canonical-startup-flow) and [Canonical Completion Flow](agent-prompts/NEXT_SPRINT_PROTOCOL.md#canonical-completion-flow). Those sections own the reading order, live-state checks, handoff requirements, and completion report; this policy does not define a competing checklist.

`ENGINEERING_COMMAND_CENTER.md` is a concise operating overview, not a running log. `SESSION_HANDOFF.md` is replaced with current truth at the end of a substantive session.

## Pull request readiness

A PR is ready for required review or founder-authorized merge only when:

- work stayed within its approved scope;
- `npm run pr:preflight -- --base origin/main` has been run after the final scope is known;
- required owner documents are present and meaningful;
- the final diff contains no unrelated changes;
- relevant local validation has passed or an external blocker is explicitly documented;
- the PR body contains every required default-template section and a real non-placeholder Summary;
- GitHub required checks are green;
- the branch is up to date;
- deterministic automated-review findings are either repaired or explicitly classified as inapplicable/protected;
- review threads are resolved only after corresponding fixes are verified on the current head;
- the PR description accurately states current scope, validation, limitations, and remaining risks.

If no independent reviewer exists, the PR must also contain the complete
founder-only exception record from ADR-009 before an administrator enables or
uses the merge path; since 2026-11-21 the record cites the founder's blanket
authorization (removal of the per-item founder-word gates) instead of a
per-item word. The exception record is not an approval and must not be
used to conceal unresolved findings.

For an otherwise-safe low-risk PR, enabling auto-merge is preferred to waiting for a second manual merge action after the ruleset becomes satisfied. Auto-merge does not waive any required status, freshness, or conversation-resolution condition.

Branch-specific changed-file counts, temporary PR blockers, and validation notes belong in `docs/SESSION_HANDOFF.md` or the pull request body. Do not preserve them as durable governance policy after the branch lands.

## Pull request templates

The default PR template is the required baseline for every pull request. `scripts/pr-body-check.mjs` enforces the presence of its required section headings and a non-template Summary inside the existing `Docs consistency` job so incomplete PR metadata fails early.

It must capture:

- summary, scope, branch, worktree, and linked issue
- startup verification against the Command Center and source-of-truth docs
- allowed-path and forbidden-path compliance
- PR preflight output, documentation impact, and `DOC_OWNERSHIP.yml` review
- exact relevant verification commands, N/A reasons for irrelevant lanes, and blocked checks
- classification of automated-review findings, review-thread resolution status, and auto-merge posture
- final `git status --short --branch`
- known limitations and follow-up work

Specialized templates under `.github/PULL_REQUEST_TEMPLATE/` provide focused review prompts for:

- backend changes
- frontend changes
- docs and governance changes
- security hardening

Specialized templates do not replace the default readiness standard. They exist to make the relevant risks harder to miss.

## Issue templates

Issue templates under `.github/ISSUE_TEMPLATE/` are required for normal public issue intake.

Templates cover:

- bug reports
- engineering tasks
- feature requests
- governance and docs tasks
- security review requests

Blank issues are disabled so every issue starts with enough scope, risk, and verification context for triage. Security-sensitive reports that include exploitable details, secrets, or customer data must use private security advisories instead of public issues.

## Label taxonomy

The canonical repository label taxonomy lives in `.github/labels.yml`.

Label groups:

- `type:*` describes the kind of work
- `area:*` describes the product or platform surface
- `priority:*` describes severity and scheduling pressure
- `risk:*` highlights release, data, security, migration, or external-service risk
- `status:*` describes review, triage, blocked, stale, or merge readiness state
- `owner:*` identifies the expected owner lane when work is split across agents or humans

Labels should be applied consistently during triage. Do not create one-off labels until the taxonomy is updated in the same branch.


## CodeQL and code-quality autofix

Scheduled and manually dispatched maintenance workflows may generate isolated pull requests for bounded CodeQL remediations or deterministic frontend ESLint fixes. They must preserve required repository checks, immutable action pinning, branch-current validation, and documentation governance. They may not write directly to `main` or autonomously change product behavior, database/schema/migrations, authentication/authorization/RLS, billing semantics, or production trust boundaries.

The F3 supplier-price scheduled sync (`.github/workflows/f3-supplier-price-refresh.yml`, weekly) is report-only under the same rule: it fetches Jones & Sons through the wired fetcher, identity-checks Menards rows with a resolved product-page identifier (`identifier_verified` only — no price provenance, no fresh date), records structured blocked/unverifiable outcomes for the remaining 47802 suppliers, uploads the report artifact, and opens or updates one deduped lapse-alert issue when rows are lapsed or inside the runbook's 14-day lead window. It never writes the price corpus or stamps fresh observation dates; verified rows land only through a reviewed PR (see `docs/operations/f3-supplier-price-refresh-runbook.md`).

The CodeQL autofix workflow pins `actions/github-script` v9.0.0 to an immutable commit. Its embedded script must remain compatible with the v9 execution contract: use the injected `github`, `context`, and `core` objects; do not call CommonJS `require('@actions/github')`; and do not redeclare the injected `getOctokit` parameter with `const` or `let`. Moving the action runtime major does not by itself authorize permission, trigger, product, schema, auth/RLS, billing, or production-trust changes.

### Non-main sprint synchronization

`docs/SPRINT_BACKLOG.md` state transitions are authoritative on `main`. Sprint governance therefore runs READY/PLANNED promotion-scope and DONE-evidence diff checks only for pull requests whose base is `main`. Pull requests targeting staging or another non-main synchronization branch still run the repository-wide sprint-state validator, documentation tests, PR preflight, and documentation-ownership checks. This prevents a stale non-main base from reclassifying historical main transitions as new promotions while preserving main-branch governance.


## Codex Playwright agent definitions

The founder-authorized Playwright setup versions only the three reviewed
`.codex/agents/playwright_test_{planner,generator,healer}.toml` definitions.
This is a narrow exception to the local Codex artifact exclusion; config,
sessions, caches and other local state remain ignored. The root pinned runner
and login-shell seed complement the existing Beta/RC evidence workflows.
Agents must preserve real failures and must not skip/fixme tests to pass a gate.
See [the runbook](testing/PLAYWRIGHT_AGENTS.md) for commands, regeneration and
authenticated evidence prerequisites. No production auth, tenant or release
certification boundary is changed.


## Playwright agent Chromium evidence workflow

`.github/workflows/playwright-agent-evidence.yml` is manual-only and holds
`contents: read`. It may execute the checked-in root Playwright suite only
against a validated non-production TradeOS Preview/Staging origin with explicit
sanitized-tenant confirmation. The default authenticated mode reuses only the
existing Beta smoke identity, verifies the expected smoke organization through
the established runtime-auth bootstrap, stores browser session state under the
runner temp directory, and removes that state before artifact upload. Optional
inputs (`estimate_stage_path`, `spec_file`, `use_test_org`) let a dispatch run
a single estimate spec against a seeded draft route as the TEST Org staging
test account (`TEST_STAGING_EMAIL`/`TEST_STAGING_PASSWORD`) instead of the Beta
smoke identity.

Authenticated checks in this lane are intentionally read-only: they verify the
canonical **Today**, **Customers**, **Projects**, **Estimates**, **Proposals**,
**Contracts**, and **Invoices** workspaces without creating or changing
contractor records or financial state. One exception to the read-only claim:
the tenant assertion loads the Settings page (or calls the Settings API), and
the Settings read path performs lazy BrandProfile adoption for tenants with
legacy branding, so it can persist a BrandProfile before the selected spec
starts; the workflow does not reverse that write. Dispatch with `smoke_org_id`
set to verify the tenant through the genuinely read-only Costbook workspace
endpoint instead (`BETA_SMOKE_TENANT_VERIFY_MODE=costbook_read_only`,
verified against the canonical org UUID rather than the label). Customer, Project, Estimate, Proposal,
Contract, and Invoice detail routes are exercised only from sanitized records
already visible to the smoke tenant; absent records must render truthful empty
states. The suite never submits proposal, signature, invoice, payment, or void
controls. Authenticated Playwright trace capture stays disabled so session
cookies are not published with failure artifacts. The lane must not receive
production credentials, mutate Production, weaken Beta Evidence guards, or be
treated as exact-head release certification. Broader or mutating contractor
lifecycle, tenant-isolation, and financial proof remains owned by Beta Evidence
/ governed RC smoke.

The checked-in Playwright agent MCP definitions and repository `.mcp.json`
launch through `tests/playwright/mcp-server.mjs`, which uses the distinct
`playwright.mcp.config.ts` without a browser origin allowlist. Interactive
agent browsing may inspect any HTTP(S) origin, but does not grant production
write authority or release certification. The standard `playwright.config.ts`,
GitHub Actions evidence workflows, environment approvals, and governed
authenticated release path retain their independent validation requirements.

The MCP Firefox browser is portable and environment-aware: the config reads
its egress proxy from `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` (either
case) at runtime and never hardcodes a proxy address or credential, the seed
forwards the resolved proxy into the persistent Firefox context (which does
not inherit the config's `use.proxy`), proxy credentials travel as separate
`username` / `password` fields because Playwright drops userinfo from
`server`, and the sandbox egress CA is re-synced into the persistent Firefox
profile at every MCP launch (`tests/playwright/sync-egress-ca.mjs`, run by
`mcp-server.mjs` before the server starts) because that CA rotates within
minutes — a profile synced once at setup time goes stale and every HTTPS
navigation fails with `SEC_ERROR_UNKNOWN`. Diagnose staleness in seconds with
`node tests/playwright/sync-egress-ca.mjs --check` (exit 2 when stale).
TLS validation stays fully on: never add `ignoreHTTPSErrors`, and never
commit a temporary local relay.

## Production Costbook 47802 supplier evidence seed

**Restricted-role connection invariant:** The seed must never run supplier writes under `DATABASE_ADMIN_URL`. Use `DATABASE_URL` when it points to the restricted app role; otherwise derive an app-role URL only when both the elevated connection reference and app-role password are present in the protected production environment. A Supavisor session-pooler URL must preserve the tenant project-ref suffix when substituting the `tradeos_app` (or explicitly provisioned app role) username. Reject missing credentials, a PostgreSQL URL with an invalid protocol, malformed pooler usernames, and any attempted reuse of the administrative role. Keep URLs and passwords out of logs and PRs. Exact workflow regression tests must prove direct and pooler cases, and the production import still requires its separate explicit confirmation and owner/admin membership boundary.

`.github/workflows/seed-costbook-supplier-prices-47802.yml` is a manual-only production operator lane for the fixed `supplierPrices47802.ts` corpus. It requires the exact `IMPORT_47802_SUPPLIER_EVIDENCE` confirmation plus explicit organization and active owner/admin user UUIDs, uses the existing `production` GitHub Environment, and serializes runs so two imports cannot race. The job verifies the fixed corpus tests immediately before mutation and then executes only the tenant-scoped background-session seed runner.


The seed is additive and replay-idempotent through the existing Regional Supplier Evidence service. It may create missing supplier records represented by the checked-in corpus, upsert supplier products, and append/replay immutable price observations. It must not mutate `Material.unitCost`, approve `SupplierPriceUpdate` rows, reprice Estimate snapshots, change schema/RLS/auth, scrape live retail sites, or promote the corpus's source canonical-key vocabulary into authoritative TradeOS identity. Any changed evidence under an existing observation key remains a hard conflict rather than an overwrite.


## Assembly Catalog read-only authenticated evidence control

The manual `.github/workflows/assembly-catalog-browser-evidence.yml` workflow
reuses the attested S027 Preview deployment-identity check, both before and
after capture, and requires two distinct real smoke identities in the same
sanitized, non-production organization. The opt-in read-only auth bootstrap
validates the authenticated org ID and Costbook role permissions via
`GET /api/v1/costbook/workspace`; it never calls the Settings GET route,
which may create legacy brand defaults. Four Playwright viewport/role cases
exercise catalog browsing only at 1440px and 390px and prohibit Assembly API
writes. Session paths are initialized from `$RUNNER_TEMP` in a step with the
runner context and deleted before the artifact credential scan. Only a
successful manually triggered run with inspected output supplies browser
evidence; no PR merge automatically certifies or deploys the feature.


The Playwright target resolver accepts the current `tradeos-costbook-<id>.vercel.app` domain pattern only for the dedicated Assembly workflow and only after the independent Vercel/Supabase identity step has succeeded. That domain pattern is **not** itself proof of Preview because Production uses it too; the old general `-web-` guard remains unchanged for other agent runs.
### ABC Supply link-only Material backfill

The protected `.github/workflows/backfill-abc-materials.yml` operator workflow now supports a confirmation-gated, production-environment, restricted-role **link-only** backfill with dry-run enabled by default. The runner processes at most 25 supplier products per tenant-scoped database session, advances by product ID, and links only a unique eligible ABC supplier SKU to an existing active Material with the same supplier, SKU, and purchase unit. It creates no Materials and changes no Material prices; new Materials still require separately reviewed, owner-approved single-product activation. This workflow has not been production-executed or proven by live ABC sandbox pricing.


## Required integration context execution — 2026-10-13

`Verify repository` runs the actual `App integration tests` job for every pull request, merge-group and main push after scope detection. The prior backend-path condition skipped this branch-protection-required context on frontend-only PRs such as #731/#732. The required integration/migration rehearsal now executes regardless of App/Web scope; other non-required backend jobs retain path scoping. No synthetic success context, branch-protection change, credential change or production database access is introduced. Existing psql provisioning and the disposable-database test runner remain unchanged. Hosted execution is required before claiming integration PASS. Rollback is restoring the job condition, which also restores the known skipped-context gap.


**Runner-path invariant (2026-10-15):** The exact operator confirmation must execute before checkout from the existing workspace root (`working-directory: .`), not the job's default `app` directory (which is unavailable before checkout). This is required by failed run #38797027952. Subsequent checked-out Node setup, contract tests and sandbox probe retain the `app` default; the environment, permissions, provider call and no-write policy are unchanged.

## ABC Supply sandbox Product API live-evidence lane — 2026-10-13

The manual-only `.github/workflows/abc-sandbox-catalog-evidence.yml` job runs only from `main` after the operator types `VERIFY_ABC_SANDBOX_PRODUCT_READ`. It checks a real ABC sandbox `client_credentials` + `product.read` token and at most two bounded Product API pages — or, in Phase 0 mode (`phase0 = true`, issue #735), exactly three pages at `itemsPerPage=1000` plus one hierarchy page, reporting counts, page latencies, and a field census only — using protected sandbox-only credentials from repository secrets or the `abc-sandbox` Environment. Phase 0 uses a 120 s per-request timeout with 2 attempts under a 20-minute job cap, because 1000-item pages exceed the 12 s interactive timeout (first live run 45901367450 failed with the generic `provider_or_schema_failure` after ~43 s). The hierarchy census records shape deviations as findings instead of failing the run (second live run 45904451563 failed on `catalog_probe_hierarchy_shape_mismatch` — real sandbox levels do not all carry `code`/`label` as documented). The hierarchy page is read through the probe-only `listHierarchyRaw`; the strict `listHierarchy()` stays the mapped path for product surfaces. A tail probe (`tail_pages`, e.g. `257,258,259`) re-reads explicit pages in isolation through the importer's `listRaw` read path (`familyItems: false`, 1000/page) and reports per-page counts, uniqueness, and status split — counts only — to diagnose a final-page shortfall; duplicate identities are counted, not failed, while provider-total drift still fails the probe. The step summary is also echoed to the job log, because the summary markdown is only readable in the authenticated web UI — the log is the API-retrievable record of the run's numbers. It has read-only GitHub permissions, no database connection, no customer OAuth refresh token, no production ABC API host, no product payload artifact, and no Material/Estimate writes. Its evidence output contains only counts and boolean statuses. Missing credentials fail closed; no success may be claimed until the real workflow passes with genuine credentials.

ABC's API Terms do not authorize permanent catalog/database copying by default. This evidence workflow must not be repurposed into a product dump, unattended API scraper, production product sync, or price automation. Persistent catalog storage, indexed replication, and daily delta require express ABC permission and a new approved tenant/RLS and licensing design. See `docs/operations/ABC_SUPPLY_CATALOG_SANDBOX_EVIDENCE.md` and issue #735.

The manual-only `.github/workflows/abc-sandbox-catalog-import.yml` job (issue #735, Phase 2) is the governed import path, not a second probe: it runs only from `main` after the operator types `IMPORT_ABC_SANDBOX_CATALOG`, with the same sandbox-only `client_credentials` + `product.read` credentials from the `abc-sandbox` Environment, and imports into a disposable Postgres started in the runner — dry-run first, then a bounded write with in-job resume (`resume_to_completion`), then the full import with an optional second identical run that must be 0 adds / 0 updates. A cross-dispatch resume by run id needs a persistent database, so it cannot run against this workflow's disposable DB. It has read-only GitHub permissions, no customer OAuth refresh token, no production ABC API host, no product payload artifact, and no Material/Estimate writes; its output contains only counts. A staging-DB run is blocked on credential placement: no single GitHub environment holds both the ABC credentials (`abc-sandbox`) and a staging database URL (`staging`), so the owner must place one half with the other before the workflow can target staging. Runbook: `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. The provider's final-page shortfall (page 259 returning 491 items against totals 258,494/259) is accepted as documented provider drift (founder decision 2026-11-30, #735): a final-page shortfall of up to 3 items is tolerated and recorded as `providerDriftItems` on the run report, and the workflow reconciliation accepts it; anything larger still fails the run.

The persistent-target workflow `.github/workflows/abc-layerbase-staging-import.yml` (issue #735) is the governed durable import path: it runs only from `main` after the operator types `IMPORT_ABC_SANDBOX_CATALOG`, in the `abc-sandbox` Environment, against the persistent Layerbase staging database `tradeos_abc_catalog_staging` — never the disposable runner database, never the application Supabase database, never production. Its `preflight` job wires `DATABASE_URL` from the `ABC_CATALOG_WRITE_DATABASE_URL` secret (owner-placed; must include `sslmode=verify-full`, must not point at Supabase) and asserts the database name, writer role, verify-full TLS, forced RLS with ingestion-flag policies, writer SELECT/INSERT/UPDATE only, and a refused unflagged INSERT, plus a live headroom gate against the 5 GiB Layerbase shared cap with the #1267 reserve (256 MiB default, 128 MiB minimum). The `import` job runs the same importer with dry-run (asserting stored counts unchanged), bounded write with in-job resume for bounded stops only, and a second identical run that must be 0 adds / 0 updates; the separate `resume` job continues an interrupted run from its checkpoint in a later dispatch by run id — the durable-path proof the disposable workflow cannot do. A capacity pause (`catalog_import_capacity_pause`) is never resumed automatically. It has read-only GitHub permissions, no customer OAuth refresh token, no production ABC API host, no product payload artifact, and no Material/Estimate writes; its output contains only counts. Current state (2026-12-05): the #1305 bootstrap is applied and verified and the writer secret is placed in `abc-sandbox`; two dry runs (47516173614, 47517013046) failed at the TLS preflight with the real `psql` error hidden, so the preflight now captures and prints the final attempt's `psql` error on failure (PR #1319). The main-only job gates mean a branch dispatch skips all jobs (run 47517762340 completed `skipped` from the diagnostic branch) — diagnostic changes to this workflow must merge to `main` before they can be tested live. The first post-merge dry run (47523669380) surfaced the real connection error: with `sslmode=verify-full`, `psql` needs a root CA file and the runner has none at `~/.postgresql/root.crt` — the preflight now points libpq at the system trusted roots (`sslrootcert=system`, appended only when the owner-placed URL does not already set one), keeping full verification. The next dry run (47525197455) failed on the TLS guard itself — there is no `ssl_is_used` function in PostgreSQL — so the guard read the stock `pg_stat_ssl` view for the current backend (`pg_backend_pid()`). That proved wrong behind the pooled writer host: dry run 47532309899 connected under `sslmode=verify-full` yet the view reported the pooler-to-server leg as non-TLS, so the guard now proves TLS client-side with psql `\conninfo` (fail closed when the psql 18 table row `SSL Connection|true` — or the psql <=17 sentence `SSL connection (protocol: ...)` — is absent; dry run 47535641518 failed closed on the sentence-only grep, and the failure branch now prints the conninfo output; dry run 47540474816 then passed the TLS guard but failed at headroom — the headroom and stored-counts steps had no `sslrootcert=system` append, #1320 having covered only the TLS step — and all four psql URL constructions now append it). Runbook: `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`. Its preflight also asserts the hierarchy-seed checkpoint columns (`hierarchy_checkpoint_page` et al.) exist on `abc_catalog_sync_runs`, failing closed with the operator script named (`app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql`) until they are applied — the importer checkpoints each committed seed page so a mid-seed stall resumes rather than re-seeds.

Catalog maintenance (issue #735 maintain leg, 2026-12-24): the first full import into the persistent Layerbase staging database completed 2026-12-14 (262,865 items, zero drift); there is no delta sync and no schedule yet, so the catalog ages from the last successful sync. ABC's delta window (`sinceLastModifiedDateTime`) reaches back at most 7 days: once the last successful sync is 7 days or more old, the next refresh must be a full reconciliation through `abc-layerbase-staging-import.yml` before any delta, never a delta alone and never a purge. `.github/workflows/abc-layerbase-delta-sync.yml` is a gated draft of the daily maintain leg — schedule present, but the job is skipped unless the repository variable `TRADEOS_ABC_CATALOG_DELTA_SYNC_ENABLED` is exactly `true`, manual dispatch requires the exact confirmation `SYNC_ABC_SANDBOX_CATALOG_DELTA`, it refuses to run without a delta importer in the checkout or outside the 7-day window, and its final step is an explicit not-implemented failure. It reuses the `abc-sandbox` environment secret names only, shares the full import's concurrency group, and never touches ABC production (#719). Enabling requires the delta importer to land, a manual dry-run and live proof, and only then the owner setting the variable. Runbook: `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md` ("Staleness and the 7-day delta window").

A separate `.github/workflows/deploy-staging-migrations.yml` workflow provides a manual staging-only migration path. It runs from `main` against the `staging` GitHub Environment, verifies the exact Supabase project ref, checks invoice backfill prerequisites, runs `app/scripts/deploy-migrations.sh`, and verifies the Prisma ledger against the build-time manifest with the shared manifest-vs-ledger comparison (`scripts/compare-migration-ledger.mjs`, strict mode). Configure the dedicated `STAGING_DATABASE_ADMIN_URL` and `STAGING_APP_DB_ROLE_PASSWORD` environment secrets; Production credentials must not be reused. This workflow does not run automatically on pushes and does not replace the protected Production migration workflow. The production promotion path (`.github/workflows/deploy-migrations.yml`) runs the same shared comparison as a pre-deploy gate (pre-deploy mode: pending migrations are the deployment's work list and are allowed; applied-untracked, unfinished, and duplicate-applied rows fail closed) and again as a strict post-deploy verification, so a production head is not accepted with a drifted ledger. The manifest (`app/prisma/migration-manifest.json`) is generated from the tracked migration folders (`npm run s072:manifest:generate`) and CI-verified exact; the comparison is per migration, not per ledger row — a historical rolled-back row with a later applied row does not fail. See `docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md`.

Deploy workflow pooler support — 2026-10-29: the deploy workflow's staging-identity check now accepts the direct staging host or the staging Supabase Transaction pooler host, with the same project-ref-suffixed username requirement as the reconcile workflow, because GitHub runners cannot reach the direct host over IPv6. For `prisma migrate deploy` it converts a verified Transaction-pooler URL to session mode (port 5432, pgbouncer param stripped); psql checks keep the secret as-is. Staging ledger stood at 47 applied of 61 tracked after the 2026-10-29 invoice-expand reconciliation; the remaining 14 migrations still require the writer-retirement attestation before the contract migration runs.


## Read-only staging Preview environment attestation

`.github/workflows/attest-staging-preview.yml` is a manual-only operator lane, gated to `main` and protected by the existing GitHub `staging` reviewer environment. Each of the two Vercel steps receives `VERCEL_TOKEN` only for its own invocation, with an explicit project ID and `staging` branch Preview scope. `scripts/staging-preview-attest.mjs` validates issuer, database and frontend API destination without logging secret values. It does not deploy, mutate configuration, change RLS, or access Production. Codeowner approval and hosted checks are required before enabling this workflow. Success does not waive service-role-key attestation, migration review or authenticated acceptance.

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

## Dependabot-generated PR-body exception (2026-10-28)

The required `.github/workflows/docs-consistency.yml` job runs for human and Dependabot PRs alike. Only the human-authored ten-section PR body check is skipped when `github.event.pull_request.user.login == 'dependabot[bot]'`; do **not** check `github.actor`, since maintainer-triggered edits preserve the original PR author. All other docs consistency, owner-document, preflight and autonomy tests continue to run. This is a narrow format exception and grants no approval, security, dependency or migration exemption.

## Protected staging invoice-expand ledger reconciliation — 2026-10-28

Issue #811 documents the dual-tool history collision: the staging Supabase migration ledger records invoice expansion `20260902232955`, while Prisma's `20260902193000_rename_invoice_line_price_columns` is absent despite both legacy and new columns, synchronization trigger, and consistent values. The approved correction is a **single, separate**, `workflow_dispatch`-only main-branch workflow in `.github/workflows/reconcile-staging-invoice-expand.yml`, protected by the existing `staging` GitHub Environment and using the *same* `deploy-migrations-staging` concurrency group as the normal staging deploy. No direct SQL stamping or automatic schema migration is permitted.

Preconditions are deliberately exact and fail closed: staging project host/ref, fixed manual confirmation, 46 completed and 0 unfinished Prisma migrations, absence of both invoice migrations from the Prisma ledger, independent Supabase historical version and SQL payload, the full set of typed/nonnullable old and new columns, synchronization trigger/function, zero divergent invoice values, and equality of independently executed and tracked SQL after ignoring only comments and whitespace. The workflow uses Prisma's supported `migrate resolve --applied` for this preexisting change and then expects exactly 47 completed, zero unfinished and **both legacy columns still present**. This is not a replacement for `deploy-staging-migrations.yml`, which still refuses uncontrolled replay. The invoice **contract** migration drops legacy columns and is not authorized until all older writers have demonstrably retired and a separate reviewed staging migration dispatch is approved. No production environment is selected.

The existing `deploy-staging-migrations.yml` must not apply the destructive invoice contract phase merely because the expand history was reconciled. While the contract is absent from Prisma history, it refuses migration deployment unless two independent signals agree: (1) the protected staging Environment variable `STAGING_INVOICE_WRITERS_RETIRED_SHA` equals `github.sha` on main, set only after verifying all old staging writer deployments and both staging aliases; and (2) the `workflow_dispatch.invoice_contract_confirmation` input equals `APPROVE_INVOICE_CONTRACT`. Staging Environment review remains mandatory. A typed input alone or a passing build is not retirement evidence.

## Staging browser-evidence tenant identity gate — 2026-10-30

The protected staging orchestrator provides a known synthetic nonproduction organization UUID to the reusable beta-evidence workflow. `auth-setup.mjs` must match that UUID to `GET /api/proxy/settings` before writing browser storage state or starting captures. For previews without a reviewed expected UUID, it must match a valid authenticated `orgId` and the exact server-returned company name. Do not use editable page text, skip isolation, or bypass the smoke membership check to obtain a green run. This source change does not authorize a migration, production access, or release certification.

## Team & Time ordered migration and bypass-role security gate — 2026-10-30

PR #827 restores reviewed-source equivalents of staging's Supabase table and integrity migrations as `20261030004500_team_time_foundation`, `20261030005500_team_time_integrity`, then `20261030010000_force_team_time_rls`. If tables are missing at FORCE, deployment raises an error instead of recording misleading history. New tables start with RLS ENABLED and no public grants. The Edge Function v6-derived candidate is captured under `supabase/functions/team-time`, with complete bounded shift pagination (not yet deployed) and server-secret PostgREST queries that use BYPASSRLS; enforcement of tenant membership, assignment, role and shift ownership stays a separate non-optional service-side boundary, tested against the source. The FORCE catalog flag alone must never be labeled effective service-role tenant isolation. Production activation is prohibited until reviewed protected staging rollout and authenticated evidence.

## Canonical beta Customer continuity assertion — 2026-10-30

The approved nonproduction beta capture must never quietly change the Project's Customer selection to satisfy evidence. The Customer → Project stage verifies either hidden context or selected-customer form value matches the newly created tenant-scoped Customer ID exactly, and confirms the resulting Project API persisted that ID. S052 explicitly requires hidden Customer context plus saved ServiceAddress reload. Missing/wrong Customer identity is a hard evidence failure; selector differences are not an authorization waiver. Protected staging reviewer and matching-SHA browser acceptance remain mandatory.

## Issue #885 protected staging Expense migration policy — 2026-11-02

`.github/workflows/staging-expenses-migration.yml` is an independently reviewed **manual staging-only** workflow. It runs only from trusted `main`, with `contents: read`, pinned checkout/setup actions, the reviewer-gated `staging` GitHub Environment and the existing serialized `deploy-migrations-staging` concurrency group. No push, unprotected source branch, or production identity may dispatch an apply.

`preflight` captures the staging Prisma ledger and catalog in one repeatable-read READ ONLY transaction. It requires every shared SQL checksum to match, the exact pinned already-applied PR #810 handoff SQL and healthy Jobs RLS/index, no unfinished/duplicate/unknown ledger rows, an entirely absent or entirely valid Expense schema and private receipt Storage. The only pending migrations permitted are the three pinned Job Expense SQLs from Issue #885. `apply` additionally requires protected `STAGING_EXPENSES_APPROVED_SHA` equal to the reviewed full source SHA, the literal `APPLY_STAGING_EXPENSES` input and independent protected staging Environment approval. Only reviewed SQL bytes are fetched as **data** and run with trusted main Prisma tooling; feature PR code, migration-branch dependencies, ledger stamping, `migrate resolve`, unreviewed DDL and unapproved constraint validation are forbidden.

Partial migration failures or changed inventory **fail closed** for manual review; automatic retries and production migration are prohibited. After a successful additive apply, retain exact SHA, run, checksum, RLS and schema proofs, clear the one-time approval variable, then deploy matching staging API before web and obtain authenticated owner/technician, private receipt and tenant-denial evidence before feature PR #891 may be merged or Issue #885 closed. See [operator runbook](operations/staging-expenses-migrations.md).

## Foreign Proposal isolation proof — PR #933

The existing Beta Evidence workflow gains three `BETA_RC_FOREIGN_OWNER_*` prerequisites (EMAIL, PASSWORD, ORG_ID) for `beta_pdf` only. The foreign identity must be a dedicated synthetic nonproduction owner/admin in the pinned distinct tenant; its session is in memory, never written to artifacts. Successful owner-scoped Proposal reads must surround the smoke PDF denial, and the validator requires that proof rather than accepting a bare 404. Preflight/full gates require the credentials, and credential-handling failures must be redacted. These are evidence inputs only and grant no new product permissions or deployment authority.

## Staging-runtime identity parity gate — 2026-11-09 (draft PR #958)

The `staging-orchestrator.yml` database preflight must accept only the identified TradeOS Staging direct PostgreSQL endpoint or the matching project-bound Supabase pooler identity, with permitted protocol/host/port/path and username suffix; its read-only Prisma migration-status step may use the equivalent session-mode port only after those checks. Staging's runtime API `/ready` may include a **public** data-plane `projectRef`, but this is derived from its configured connection and does not reveal a secret or prove tenant authorization. An API health signal cannot replace authenticated smoke-tenant and cross-tenant-denial evidence. The workflow and field remain subject to normal PR reviews, protected GitHub staging environment approval, exact SHA API/web deployment correlation, and the no-production-mutation boundary. This addendum describes existing staging safeguards being reconciled in [draft PR #958](https://github.com/404TradeOS-LLC/TradeOS/pull/958); no rollout or policy exception is granted.


### PR Commander unattended execution (live since 2026-11-11, PR #967)

Merged 2026-11-11 as PR #967 (main `45faeff6`) and explicitly enabled the same day: scheduled write execution is gated by **both** `TRADEOS_PR_COMMANDER_WRITE_ENABLED=true` and `TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED=true`, each exactly `true`. The rollout gates passed first: hosted checks green on the PR head, review reconciled (CodeRabbit dismissed its change request), a dry-run sweep verified zero writes, the repair-push secret confirmed present, and a scoped manual armed run (run 43101793905) demonstrated correct behavior. No migration, staging, production, review, or branch-protection gate is relaxed. See [PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

## Staging fixture selection repair — 2026-11-12

Beta Evidence may explicitly select the existing encrypted TEST_STAGING fixture
only for the pinned synthetic TEST Org in staging. This is an evidence identity
choice, not an auth/RLS/role or credential change. Its exact organization UUID
and label must pass configuration preflight and the existing authenticated API
assertion; missing selected secrets never trigger fallback to another identity.
Protected environment, production-denial, source identity, tenant-denial and
artifact credential scanning gates remain mandatory.

Production migration target preflight also rejects decoded `host` query keys,
including percent-encoded spellings, because Prisma gives that parameter
precedence over the validated URL authority. Approved direct and session-pooler
connections retain their existing validation; errors never include credentials.

The main-only, protected staging [actual public database restore rehearsal](operations/staging-database-restore.md) retains only sanitized seven-day evidence; raw backups stay ephemeral and source access is read-only. Passing this workflow does not certify Auth/storage or production recovery. Actual `tradeos_private` dependency DDL is included without private table data; its restored tables must be empty. Disposable service logging is disabled so cleanup cannot publish failed SQL. The dark [backup workflow](operations/BACKUP_NIGHTLY_WORKFLOW.md) (`backup-nightly.yml`) dumps the DB and exports storage objects, age-encrypts both, and copies them to a dated Cloudflare R2 prefix with `pg_dump` pinned to PostgreSQL 17 (PGDG); the Dec 29 schedule/alert/retention change adds the nightly schedule (06:17 UTC, both targets), a 26 h freshness watchdog + deduped alert issues, and planner-bounded retention pruning, and introduces the reviewer-free, main-only-branch-policy `backup-production` environment for the unattended production backup job (the decrypting drill stays on reviewer-gated `production`). It merges dark: every scheduled job is gated on the repository variable `BACKUP_NIGHTLY_ENABLED == 'true'`, so nothing runs on schedule until Billy enables R2, places the backup secrets himself, a manual drill passes green from main, and he sets that variable; until then manual dispatch fails closed and RPO is not met. Dec 31: all five R2 jobs set rclone `no_check_bucket=true` + region `auto` because the R2 token is bucket-scoped to the pre-existing bucket and cannot CreateBucket.

## Crew GPS candidate migration boundary

The [crew GPS staging runner](operations/staging-crew-gps.md) operates from trusted main inside the existing staging Environment and migration concurrency group. It pins the migration checksum and checks the live PR head at dispatch. Apply requires protected approval for that exact SHA. It does not run the candidate's code with migration credentials or modify production.

## ABC import capacity evidence

Operators must use a verified destination quota for ABC catalog imports. Lowering the free-space reserve does not authorize writes to staging or production, and a capacity pause does not satisfy the full-import gate. [Import runbook and evidence](architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md).

## ABC catalog live RLS evidence workflow boundary — #1331 thread-11 (2026-12-15)

`.github/workflows/abc-catalog-rls-evidence.yml` is the sole governed path for the #1331 thread-11 live RLS proof against the Layerbase staging catalog. It is dispatch-only (`workflow_dispatch`), the job runs only from `main`, dispatch requires the exact confirmation `RUN_ABC_CATALOG_RLS_EVIDENCE`, workflow permissions are `contents: read`, and both role URLs (`ABC_CATALOG_READ_DATABASE_URL`, `ABC_CATALOG_WRITE_DATABASE_URL`) come only from the `abc-sandbox` GitHub environment — never from repository or organization secrets, and never echoed. Design #1271 §2 keeps the reader URL out of the import workflow; this dedicated evidence workflow is the one deliberate exception, scoped to manual dispatch on `main` inside `abc-sandbox`. Widening that scope (another trigger, branch, environment, or workflow) requires a new reviewed governance change. The run fails closed: a missing secret fails the step, and any failed or pending/skipped test — or zero passed tests — fails the result check, so a skipped suite can never be recorded as a pass. Placing the reader secret in `abc-sandbox` is an owner action that has not happened yet; until it does and a dispatch passes on `main`, the proof is unrun and thread-11 stays open.

## Logo backfill staging evidence workflow boundary — #870 check 7 (2026-12-21)

`.github/workflows/logo-backfill-staging-evidence.yml` is the governed operator shell for #870 check 7 (the PDF logo storage-reference backfill dry run in `docs/operations/870-logo-staging-acceptance.md`). It is dispatch-only, runs only from `main`, requires the exact confirmation `RUN_870_LOGO_BACKFILL_DRY_RUN`, workflow permissions are `contents: read`, and the job runs inside the `staging` GitHub environment. Before anything runs it proves the database identity is the staging project `qfbgdkbamfaasmtjfyru` (direct host or pooler with project-ref username) and refuses otherwise; it can never select production. The backfill is invoked without `--apply` and the run asserts `writes=false` in the summary, so the evidence run writes nothing. Secrets come only from the `staging` environment and are never echoed; the constructed app-role `DATABASE_URL` is masked. `SUPABASE_SERVICE_ROLE_KEY` is deliberately absent: a logo recorded only as a storage URL then reports `skippedUnverified` instead of being metadata-verified, which the read-only state probe makes visible before the dry run. TLS is `sslmode=require`, the repo-wide staging posture: `verify-full` with system roots was tried first and failed closed on dispatch 50735623451 because the Supabase pooler certificate chains to the Supabase root CA (dashboard-download only, `prod-ca-2021.crt`) and Prisma 6 does not support `sslmode=verify-full`; pinning that CA is a separate hardening change. Widening this scope (another trigger, branch, environment, an `--apply` path, or the service-role key) requires a new reviewed governance change. The one-off Gemini-to-Render transfer (founder-approved Dec 30, 2026) ran once Dec 30, 2026 (run 52848282626, success) moving `GEMINI_API_KEY` from the GitHub staging secret to the Render free staging service inside CI, masked and names-only; the workflow file was deleted after that single run.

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
Schema-drift guard (audit finding 17, 2026-12-27): `prisma migrate diff` output must never be applied as a migration without review — 14 migration tables have no Prisma model and partial unique indexes (including the one-active-payment-attempt guarantee) are unrepresentable in the schema, so a generated diff proposes destructive drops. Known drift is frozen in `app/prisma/schema-drift-baseline.json`; `app/scripts/schema-drift-guard.cjs` runs in migration-safety CI (static + real migrated-database diff) and fails on any new drop or stale baseline entry. Modelling a baselined object shrinks the baseline in the same PR; growing it requires a reviewed reason in the PR body.

Note (2026-12-29, integration C-M4): #1631 enable stack merged dark via integration batch; flags OFF, leads dark, staging proof post-merge, production click remains Billy's. Nothing enabled or sent.

Note (2026-12-29, Tier 2 batch C, held draft): backup-nightly restore-verify listing root corrected to the bucket root (selector prefix contract); workflow stays dispatch-only, main-only, and dark until Billy places R2/secrets. No governance rule changes.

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

Prisma pin guard (2027-01-02): Prisma stays on major 7 until a dedicated
Prisma 8 migration lane lands (#1719 closed unmerged; Dependabot ignores
>=8). Every operational Prisma CLI invocation is pinned —
`npx --no-install prisma` in CI/scripts (local lockfile resolution only,
never a registry fetch) and `npx prisma@7` in documentation examples —
and `scripts/prisma-pin-check.mjs` (in `pr:test`) fails on any unpinned
or wrong-major invocation and on `prisma`/`@prisma/client`/
`@prisma/adapter-pg` drifting off ^7.x together.

SEC-1 legacy portal retirement (2027-01-01): `.github/workflows/retire-legacy-portal-staging.yml` is a manual, main-only, staging-pinned workflow that inspects and (in retire mode) deletes the legacy `customer-portal` Supabase Edge Function from staging. That function has no source or caller in this repo; the canonical portal is the Express `/api/v1/customer-portal` router. Production has no Edge Functions and this workflow cannot select it.

> Jan 1, 2027: branch cleanup remains list-only without explicit founder go-ahead plus content-containment proof; squash-merged branches are not ancestry-merged and must not be deleted on PR state alone.

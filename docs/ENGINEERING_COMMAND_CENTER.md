---
status: current
owner: platform
last_verified: 2026-12-31
source_of_truth: true
related_code:
  - AGENTS.md
  - docs/TRADEOS_BIBLE.md
  - docs/CURRENT_STATE.md
  - docs/ROADMAP.md
  - docs/SPRINT_BACKLOG.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/SESSION_HANDOFF.md
  - docs/CI_ACCELERATION.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
  - .github/CODEOWNERS
  - docs/decisions/ADR-009-solo-maintainer-founder-merge-exception.md
  - scripts/pr-preflight.mjs
  - scripts/pr-body-check.mjs
  - scripts/sprint-state-check.mjs
  - scripts/live-sprint-evidence-check.mjs
  - .github/pull_request_template.md
  - .github/workflows/docs-consistency.yml
  - .github/workflows/verify-repository.yml
  - .github/workflows/reconcile-production-migration.yml
  - .github/workflows/dependabot-patch-automerge.yml
  - .github/workflows/sprint-governance.yml
  - .github/workflows/migration-safety.yml
  - .github/workflows/s036-index-evidence.yml
  - app/scripts/s036-index-evidence.sh
  - .github/workflows/stale-pr-check.yml
  - .github/workflows/s027-browser-evidence.yml
  - .github/workflows/s059-browser-evidence.yml
  - .github/workflows/s068-browser-evidence.yml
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
---

# TradeOS Engineering Command Center

Founder decisions recorded (2026-12-31): S091 founder-dogfooding only
(Mike Lockler first later, note unsent, S091 stays `BLOCKED`); S090
Stripe sandbox only, livemode OFF until after S100 GO + separate pricing
decision (S090 stays `BLOCKED`); S100 GO criteria adopted
(restore/migration/secrets/billing-sandbox/S099; sprint count not a
criterion; S100 stays `PLANNED`). Detail: `docs/SPRINT_BACKLOG.md`
S090/S091/S100 records. Nothing enabled, sent, charged, or marked DONE.

S096/S098 DONE (2026-12-30): integration batch PR #1789 merged as squash `0e613cb1f`; retained nightly/RC run (S096) and retained staging s098 run + dispatcher-fixture provisioning (S098) are post-hoc certification, recorded in `docs/SPRINT_BACKLOG.md`.


S096 update (2026-12-30, lane D): scheduled full-regression evidence implemented — nightly cron + release-candidate dispatch with exact-SHA identity guard, identity/app-unit/integration-RLS/migration/browser/web jobs, redacted diagnostics + run manifests (`scripts/s096-regression.mjs`), stale artifacts fail, flaky ownership explicit, read-only/no secrets/no production mutation. DONE on merge (merged=DONE); first retained nightly/RC run is post-hoc certification. Contract: `docs/testing/S096_SCHEDULED_FULL_REGRESSION.md`.
S098 update (2026-12-30, lane D): multi-role multi-viewport contractor evidence implemented as bounded `s098` beta-evidence scenario (owner/admin/dispatcher/technician/customer matrix, console/network + credential scan + tenant denial, validator-gated; dispatcher fixture unprovisioned = exact gap, retained staging run post-hoc). DONE flip follows merge (merged=DONE). Contract: `docs/testing/S098_MULTI_ROLE_EVIDENCE.md`.


## Sprint evidence gates removed — merged = DONE (2026-12-30)

Billy (2026-12-30 13:42 EST) removed sprint evidence/certification gates as DONE/sequencing blockers: merged implementation = DONE, certification post-hoc, hard gates and merge bar unchanged, DONE ≠ enabled. S048, S061, S062, S063, S094, S102, and S103 are DONE on merged evidence (post-hoc certification owed per sprint in `docs/SPRINT_BACKLOG.md`); S097 DONE via PR #1621 merged `a34fc901b`; S050/S070/S095/S096/S098/S101 also DONE. No numbered sprint is `READY` — remaining PLANNED wait on BLOCKED dependencies. This supersedes the sprint-gate claims in the dated sections below.

Update (2026-12-30, S101 reconciliation): S101 is DONE — tour implementation merged via integration C-M4 #1738 (`ce99f7d90`), last dependency S048 DONE in #1775, stale local-prep record reconciled; signed-in 390/1440 evidence is post-hoc. S095 automatable remainder merged in PR #1783 (nested-main/nav/status fixes + extended guard); S095 stays `PLANNED` only on dependency S070, manual keyboard/screen-reader certification post-hoc. Detail: `docs/SPRINT_BACKLOG.md` S095/S101 records.

## Sprint state reconciliation — 2026-12-26

S094 remains sole `READY` (implementation + repair rounds merged through #1602 `cd9f4080a`; retained evidence re-run gated on Vercel serving return, budgets unchanged). Stale `PLANNED` statuses corrected: S102 (#1604 merged) and S103 (#1596 sandbox merged, livemode fence OFF) are `IN_REVIEW` pending retained evidence; S101 stays `PLANNED` (local prep only). Main `2e0b3f224`, staging `f78fc3d87` contains main, zero open PRs, serving 402 paused. Detail: `docs/SPRINT_BACKLOG.md` S094/S101–S103 records and `docs/SESSION_HANDOFF.md` 2026-12-26 entry. This governance commit is local/unpushed and lands in the first docs train on serving return (merge to main would trigger a production build while paused).
## Dec 25 operating state — serving paused, local-only (2026-12-25)

`main` is `2e0b3f224`. Production/staging serving is paused since 2026-12-24 (Vercel fair-use Fluid Active CPU, 402 `DEPLOYMENT_DISABLED`, ends 2027-01-23 unless the plan changes; upgrade choice is Billy's, pending). Billy directed continuing locally as fast as possible: lanes build/test locally and stage evidence unpushed, with no deploy promises until serving returns and the serving SHA is re-verified. Status and owed list: CURRENT_STATE.md "Dec 25 state" and SESSION_HANDOFF.md. Beta posture: founder dogfooding only.

## Joist steal-list queued S101–S103 — 2026-12-21

Billy approved (2026-12-21, after reviewing the Joist app) queueing three competitive-parity sprints in Phase 16 of `docs/SPRINT_BACKLOG.md`, all PLANNED: S101 guided first-run tour (estimate→proposal send→invoice→job, skippable; deps S048, S058), S102 deposit + payment-schedule terms on estimate/proposal (deps S054, S058; portal rounded-dollar display, cent-exact ledger), S103 portal online payments (deps S058, S102; provider decision is Billy's, design/sandbox only — no live payment activation or customer money without his explicit word). Costbook/Athena differentiators preserved; no feature-tier paywall gating. Sprint-count invariants updated 100→103. S058 remains sole READY.

Lane B Dec 25 (local/unpushed): S102 gaps built dark/additive (split, clear-defaults, fixed-date cron flag-off, credit COs, contract-PDF milestone snapshot) and the S050 readiness contract written; S050 remains PLANNED behind S048 DONE (founder PENDING rows) and the sole-READY slot (S094).
Update 2026-12-25 (local, unpushed): S102 implementation merged to main as #1604 (`2e0b3f224`); the bounded `s102` Beta Evidence scenario is built locally on `forge/s102-beta-evidence` (negative refusal, cent-exact authoring, frozen send/acceptance, deposit-due/fixed-date visibility, portal rounding, milestone bill/partial/paid, contract snapshot, denial matrix, 1440/390 surfaces; splitting/cron/contract-PDF-section/direct-RLS legs gap-exact). No dispatch: serving pause gates staging evidence, and promotion order behind S094/S097 remains a governance call. S102 is not DONE until a retained full staging `s102` run passes at the exact staging SHA.

## Required app build memory

The required Verify repository app build, app typecheck, and integration-test step use a 4 GiB Node heap limit after repeat heap exhaustion on the default runner. Changes to the workflow exercise the app jobs. Dependency audit, unit tests and integration remain required.

## Autonomous coordinator execution — PR #979 (merged 2026-11-13 as `e30b8d4a`)

Founder-requested default: `EXECUTE → VERIFY → RECONCILE → ADVANCE` for an approved engineering workstream. One coordinator checks actual connected tool capabilities and permissions, selects the highest-priority independent eligible task, repairs validated code/CI/review findings through the existing PR, runs exact-head gates, and advances after a fresh per-mission preflight. No new commander service, repo boundary, blanket production approval, automatic paid dependency installation, or unverified acceptance is implied. Merged PR #979 updates AGENTS and the canonical next-sprint protocol; it does **not** assert that the PR Commander runtime or schedules now implement autonomous repair/dispatch. Implementing and proving that behavior remains a separate existing-work reconciliation task. See `docs/REPOSITORY_GOVERNANCE.md`.

## Invited beta mission — 2026-11-06

Founder-approved first cohort is 1–3 businesses, free, real work, readiness-gated: Customer → Project → manual/reviewed-AI Estimate → Proposal → contractor-delivered PDF. [Invited beta operations](operations/INVITED_BETA.md) owns the gate register and onboarding/incident sequence. The candidate `beta_pdf` scenario reuses Beta Evidence, exact SHA guards and four widths without requiring contract/invoice execution. Existing full-release sprint gates are unchanged; clarification, disputed pricing, shared security/environment parity and actual recovery remain blockers. Source checks do not certify launch.

## Production database target preflight — pending source review (2026-11-12)

The protected production migration workflow currently relies on its Environment and secrets but does not assert the admin URL's target project in-code before running Prisma. A separate draft proposal introduces an exact production Supabase project/region/port check in a nonsecret Node preflight step before schema migration, with negative tests for staging and spoofed pooler URLs. It leaves `main` push triggers and protected approvals unchanged; until reviewed and merged, this hardening is unshipped. It does **not** authorize applying PR #977, suppressing maintenance-window requirements, bypassing Env reviewers, or releasing PR #956.

## PR #810 staging dependency — proposed protected runner, 2026-10-30

Main-only apply cannot consume the draft feature migration. A separate
infrastructure-only PR proposes `staging-job-handoff-migration.yml`: trusted main
tooling, exact SQL checksum, manual preflight by default, protected staging
source-SHA approval plus typed apply confirmation, no feature-code execution
under credentials. This branch changes no Prisma migration or production
workflow and does not queue production migrations by its path changes.
Live read-only inventory matches all 66 completed staging migration names and
checksums; only the Job handoff is pending against main plus the reviewed SQL.
Jobs RLS is enabled and forced. No apply or step-9 browser PASS is claimed.
See [the operator plan](operations/staging-job-handoff-runner.md).


## Staging invoice schema and ledger collision preflight — 2026-10-27

The staging migration workflow refuses to run tracked Prisma migrations if invoice selling-price columns already exist but the corresponding Prisma migration is absent from the ledger, or if a recorded expand migration is missing expected columns. An untracked Supabase-side expansion was verified in staging; do not bypass the fail-closed preflight. Reconcile the historical expand migration against the staging schema and both migration ledgers, then separately review the destructive contract phase and old Preview writers before allowing it to drop legacy invoice fields. This safeguard makes no database mutation and does not certify staging readiness.

Staging invoice-expand reconciliation — 2026-10-28: the `main`-restricted, confirmation-gated `.github/workflows/reconcile-staging-invoice-expand.yml` records the already-applied expand migration (`prisma migrate resolve --applied` only) after read-only assertions on the staging schema and both ledgers. Its staging-identity check accepts the direct staging host and the staging Transaction pooler host (`aws-0-us-east-2.pooler.supabase.com`), because GitHub runners cannot reach the direct host over IPv6. For pooler URLs the guard additionally requires the connection username's project-ref suffix to equal the staging project ref, since the pooler hostname alone is regional rather than project-specific. The workflow makes no schema change and leaves the remaining migrations and both legacy invoice columns untouched. The Prisma CLI history step converts a verified staging Transaction-pooler URL on port 6543 to the same project's session-mode port 5432 before `migrate resolve`; transaction pooling is never used for the Prisma history write.



## Staging repair approval gate and certification — 2026-10-27

TradeOS retains an isolated Supabase Staging project (`qfbgdkbamfaasmtjfyru`) and two separate Vercel Preview deployments for backend `tradeos-costbook` and frontend `tradeos-costbook-web`. The manual `.github/workflows/repair-staging-supabase-auth.yml` job is a privileged recovery workflow: execute it only from `main`, inside the existing `staging` GitHub Environment approval gate, with its explicitly typed confirmation. Inject `VERCEL_TOKEN` only into the four required steps, not checkout or dependency installation, and use environment-based CLI authentication instead of a token command argument. Do not weaken production protections to make staging tests pass.

The October 27 staging read audit found an active/healthy database, 46 applied Prisma migrations (no unfinished/rolled-back entries), and three Team & Time tables with RLS enabled but not FORCE RLS. Current `main` has 61 tracked migration folders, so **15 migrations require review and staging-only preflight** before a newer runtime may be called schema-compatible. Older immutable Preview builds pass backend `/health` and `/ready` and render the web login, but use different old commits. The newer staging commit `959e3ef4` triggered builds that Vercel intentionally ignored because `vercel-ignore-build.sh` found no relevant source diff. This is not a successful staging deployment.

**Blocked as of this audit:** Vercel Preview environment-variable metadata responds HTTP 403 for both projects, preventing independent proof that the URL, application database and service-role credentials target staging rather than production. Do not push a potentially incompatible runtime, promote a stale Preview, or apply migrations by guessing credentials. First restore scoped read access, validate both deployment target bundles without exposing secrets, then use the dedicated `main`-restricted staging migration workflow, record its ledger/RLS evidence, explicitly redeploy matching reviewed API/web commits, and capture owner/office/technician authenticated journeys. See `docs/QA_PREVIEW_DEPLOYMENT_CHECKLIST.md` and the October 23 environment audit.

## Staging S052 identity provisioning — 2026-11-27

A 2026-11-26 dashboard check found the S052 synthetic identities exist only in staging Supabase Auth — no `public.users` rows and no TEST Org memberships — so the inactive-member flip and the admin sign-in cannot run. The manual, staging-only `.github/workflows/provision-staging-s052-identities.yml` creates those app rows (admin active with role admin; inactive member `is_active=false`) for the two auth users, idempotently; it never sets passwords and never reverts a founder flip. The foreign-org admin membership is provisioned only when a foreign owner email is passed at dispatch. The same check found four RLS tables with zero policies; those are intentional (Team & Time is Edge-Function-only via service_role; ABC OAuth states are SECURITY DEFINER-wrapper-only) and are recorded in `docs/architecture/INTENTIONAL_ZERO_POLICY_TABLES.md` — do not add policies to them.

**Dec 1, 2026 update:** the foreign-org admin membership for the foreign owner email was created by run 46789866855, but the run reported failure — its verification count query used `psql -c` with `:'foreign_email'`, which psql does not interpolate in a `-c` command string (syntax error at or near `:`), even though both inserts had committed. Fixed in PR #1240 by switching the count check to the heredoc pattern the insert steps already use; the fail-closed count check is unchanged. A re-run of the fixed workflow from its fix branch (run 46791876108) could not execute at all: the `staging` GitHub Environment's deployment branch policy allows only branches `main` and `staging`, so the job failed at startup with zero steps, no secrets, and no logs. Do not add feature branches to the policy to work around it. Green confirmation requires a re-run from `main` after the fix merges.

## Staging orchestrator — single authoritative staging run — 2026-10-27

`.github/workflows/staging-orchestrator.yml` replaces ad-hoc staging certification with one run identity: push to `staging` (or dispatch the staging head) and the run records one approved SHA, preflights the staging database read-only, waits for both Vercel Git deployments of that SHA to reach READY and for each staging alias to report the approved SHA from its own live identity endpoint, verifies runtime identity (including the frontend alias identity, not reachability only), re-verifies the staging head, captures canonical beta evidence, and publishes one PASS/FAIL verdict naming the first failing dependency and its repair. The evidence resolver no longer consults the `BETA_RC_DEPLOYMENT_SHA` repository variable on the staging path (it is set but updated only out-of-band, and a stale value failed every staging push); live correlation is the SHA proof, and the variable is still asserted only for the explicit `require_sha_correlation` scenarios (`s052`/`s053`/`s056`/`beta_pdf`). The diverged staging branch was archived at `archive/staging-20261005` (old head `959e3ef4`) and recreated from current `main`; it now takes fast-forwards from approved SHAs only. The Vercel ignore scripts unconditionally proceed on the `staging` branch, so one staging push builds both apps at one SHA instead of the previous path-filtered mismatch (a docs-only staging push previously skipped one app entirely).

What the orchestrator does NOT do yet, stated plainly: it has not demonstrated a live full PASS. Its first real run will fail closed at the database preflight until the two staging secrets are entered, and at the Vercel wait until a team-scoped token exists; beta evidence additionally needs its provisioned smoke identity (present by name) and its data-plane/tenant-isolation prerequisites (`BETA_RC_SUPABASE_PROJECT_REF` and either `BETA_RC_FOREIGN_PROJECT_ID` or `BETA_RC_FOREIGN_CUSTOMER_ID`, both present by name); for S052/S053 scenarios, identities that do not currently exist. Do not present the workflow file, a READY badge, or a branch alias as staging acceptance. When those three blockers clear, the next staging push is the demonstration: one SHA, two READY deployments, verified `/health`/`/ready`, and a beta-evidence bundle under one run.


## ABC Supply material activation pilot — 2026-10-09

Production SQL read verification after the 47802 evidence seed reports 3,188 SupplierProducts, 3,188 source price observations, six Suppliers, and **zero active Materials / zero SupplierPriceUpdates**; observations are assigned to one tenant and historical rather than authenticated live ABC quotes. The new protected GitHub Actions workflow `preview-abc-supply-material.yml` makes the existing exact-product activation operator's **read-only** mode available to an owner/admin on mobile using the application user/organization IDs exposed by Settings → Costbook. Actual activation still needs independent SKU/UOM and baseline-cost authorization and explicit `--apply` outside this workflow. Live ABC sandbox quote and durable token rotation remain unproven until a reviewed Material becomes eligible.


## S073 release-critical RLS coverage — DONE 2026-11-22

Founder authorization starts S073 from current `main` `37deee0bad44d8c3ca4ad65f7e89d15190d7cae3`. Dependency S051 is DONE and no live S073 implementation lane exists. The implementation target is evidence, not policy redesign: derive every S052-S060 persisted resource from the S051 matrix/current route-service code, map it to current forced-RLS migration/policy evidence, and require disposable-PostgreSQL same-org/cross-org proof. Existing `rls.integration.ts` covers many core records, but direct live coverage is absent for at least customer-portal token/session rows, estimate line items, and invoice line items. If testing exposes a policy defect, record a blocking owner and stop before schema/migration/RLS/auth changes.

Completed: implementation PR #1000 merged 2026-11-21 as `4d8f8a74` (coverage matrix, deterministic validator, live PostgreSQL evidence); portal request-context repair PR #1001 merged 2026-11-18 as `6f860f34`. S073 is DONE. S082's S073 dependency is satisfied; S082 remains BLOCKED until its full acceptance/evidence set is reconciled.

## S059 customer portal access and session certification — DONE (implemented by merged PR #1032, 2026-11-23; READY 2026-11-22; evidence completed 2026-12-18)

Governance-only readiness promotion from current `main` `c430fd17`. Dependency S051 is DONE (PR #538); live overlap rechecked 2026-11-22 found zero open PRs and no S059 lane. The prior readiness branch `origin/docs/s059-readiness-promotion` (PR #619, closed unmerged 2026-10-04 as superseded behind then-READY S053) is stale and was not reused. ADR-010 (Accepted) governs the magic-link model, implemented on main: staff issuance, single-use hashed tokens, short-lived hashed sessions, fail-closed redemption, replay/revocation protection, forced-RLS customer-scoped reads; S073 live PostgreSQL evidence covers `customer_portal_access_tokens` and `customer_portal_sessions`. The sprint certifies that model with retained authenticated browser evidence at 1440/1024/768/390 plus negative security evidence (replay, expiry, revocation, malformed, cross-tenant, cross-customer, unauthenticated, wrong-role), without broadening customer authorization or retaining bearer material. No new customer identity/authorization model, RLS-policy, migration, role/permission, authentication, portal-principal, or production database change is authorized; S054's separate portal decision is not a dependency. Update 2026-11-23: implementation merged as PR #1032 (squash `0a3aeefe`); S059 is now `IN_REVIEW` with full acceptance still owed (browser-evidence workflow dispatch + B6/E4 staging-DB write access, both Billy-only). No sprint is currently `READY`; next eligible sprint NONE. S068/S069/S071 remain `PLANNED` (higher-numbered, each needing its own promotion). Update 2026-12-13: authenticated browser-evidence run `49190693109` passed against staging `792280a0` (20 PASS at 1440/1024/768/390, credential scan PASS) after evidence-script repairs (same-origin `Origin` on staff proxy mutations, DTO-normalized contract status `sent`); run recorded in `docs/architecture/S059_CERTIFICATION_EVIDENCE.md` §8. Partial evidence only — S059 stays `IN_REVIEW`: A4 wrong-role denial still owed (provisioned S052 admin holds `documents.manage`, issue returned 201 and was revoked; no staff identity without `documents.manage` provisioned) and B6/E4 expired-token/session browser states remain BLOCKED on staging-DB write access (owner: Billy) with live-PostgreSQL substitute. A same-day DONE marking was corrected back to `IN_REVIEW` after Codex/CodeRabbit review, per the readiness contract (record the blocker and stop). S074 remains gated on S059. Update 2026-12-18: Billy approved the closeout (Forge-handled fixtures, staging/synthetic only); amendment PR #1468 merged as main `f5d33b1a`, staging promoted to `72c5ec6e` (nine-file delta preserved, `/ready` 42), and full browser-evidence run 50258352150 PASSED with all 23 cases PASS and 0 blocked — A4 wrong-role denial (403, token row count unchanged), B6 expired link (410, no session created), E4 expired session (401) included — credential scan PASS, fixtures cleaned up and the technician membership restored to disabled. S059 is DONE; with S052 also DONE, both outside-beta evidence gates are closed and the beta GO decision remains Billy's.

## S068 readiness — READY 2026-11-23

Governance-only readiness promotion from current `main` `bf23a3f5` on the founder's word ("promote every sprint that is ready"). S068 has no dependencies; live overlap rechecked 2026-11-23 found no competing lane (open PRs #1044, #1045, #1048, #1049, #1052, #1053 own none of the change-order scope). S068 certifies the implemented change-order contract (draft/approved/rejected state machine, portal review, audit, downstream visibility without mutating historical snapshots) per `docs/architecture/S068_CHANGE_ORDER_CUSTOMER_WORKFLOW_PLAN.md`. S069 and S071 also have satisfied `Dependencies:` but stay `PLANNED` — the sprint-state validator allows at most one `READY` sprint at a time, so each gets its own promotion after S068 leaves `READY`. `Release certification prerequisites:` are reference-validated only and do not block `READY`. No migration, role/permission, auth/RBAC/RLS policy, or production change is authorized by this promotion. S068 is the next eligible sprint. Update 2026-11-24: implementation in branch `feat/s068-change-order-certification` (03:00 sprint runner) — attributable `change_order.approved` / `change_order.rejected` activity events with the acting staff user as actor (GAP-1 fix, draft-only guard added), focused service/controller tests, live-PostgreSQL snapshot-stability integration test (CI-verified-only), S068 browser-evidence workflow + capture script + contract test (16/16), and `change_order` registered as an `IntelligenceEntityType` so the decision events are queryable through the typed activity filter. Customer portal approve/reject stays BLOCKED by design (ADR-010); no downstream roll-up into estimates/invoices/contracts exists (GAP-3, founder decision). S068 moves to `IN_REVIEW` on merge; browser-evidence dispatch from `main` is still owed and staging promotion waits for the field-closeout run to finish.

## S069 readiness — READY 2026-11-24

Governance-only readiness promotion from current `main` `1388baae` on the founder's word ("promote every sprint that is ready"). S069 has no dependencies; live overlap rechecked 2026-11-24 found no competing lane (sole open PR #1066, CodeQL memberships rate limit, owns no closeout/warranty scope; #1065 Copilot repair lane owns disjoint switcher files). S069 is build work — no punch/closeout/warranty models exist on main — building the field-completion → punch/closeout documents → customer handoff → warranty record workspace per `docs/architecture/S069_CLOSEOUT_WARRANTY_WORKSPACE_PLAN.md`, tenant-scoped and auditable, without inventing unsupported warranty promises. S071 also has satisfied `Dependencies:` but stays `PLANNED` — the sprint-state validator allows at most one `READY` sprint at a time, so it gets its own promotion after S069 leaves `READY`. `Release certification prerequisites:` (S057/S058, both PLANNED) are reference-validated only and do not block `READY`. The promotion authorizes no specific migration, role/permission, auth/RBAC/RLS policy, or production change; the implementation PR's migration follows the normal queue path. S069 is the next eligible sprint. Update 2026-11-24: implementation in branch `feat/s069-closeout-warranty-workspace` (base main `efcaa8f2`, rebased from `a4144ff0` after CodeQL warning fixes #1070–#1072 merged) — three new models with forced RLS (`PunchItem`, `ProjectCloseout`, `WarrantyRecord`, migration `20261124120000_add_closeout_warranty_workspace`), closeout service/controller/routes at `/api/v1/closeout`, project-workspace Closeout tab, read-only portal handoff, closeout document served as HTML, live-PostgreSQL RLS + snapshot-stability integration coverage, S073 matrix extension, and S069 browser-evidence workflow + capture script + contract test (19/19). The RLS test caught a real defect: the deployed `current_app_can_write()` helper includes technician, so the migration spells out the manager roles explicitly in all 12 policy predicates. S069 moves to `IN_REVIEW` on merge; browser-evidence dispatch from `main` is still owed.

## S071 readiness — READY 2026-11-24

Governance-only readiness promotion from current `main` `0d2ec04b` on the founder's word ("promote every sprint that is ready"). S071 has one dependency — S051, `DONE` through merged PR #538; live overlap rechecked 2026-11-24 found zero open PRs, no S071 remote branch, and no live S071 lane (the F7 public-portal lane owns disjoint customer-portal/proposal files). S071 is contract + evidence-automation work, not certification of an implemented contract: `/health` already reports `commitSha` and `/ready` already reports the non-secret `checks.database.projectRef` on main, and per-workflow identity proof already exists (`app/scripts/s059-deployment-identity.mjs`, reused by the S068/S069 browser-evidence workflows) — but the expected SHA is operator-attested (`BETA_RC_DEPLOYMENT_SHA` / `S059_EXPECTED_SHA`), the runtime publishes no environment or backend host, and each workflow re-proves identity ad hoc. S071 replaces that with a runtime build/environment identity contract (commit, environment, backend host, non-secret data-plane identifier, fail-closed on mismatch) per `docs/architecture/S071_DEPLOYMENT_IDENTITY_PLAN.md`. No secret fetched, decrypted, asserted, or retained; no production deployment or production data plane accepted; no new deployment pipeline, hosting change, or trust boundary. The promotion authorizes no specific code change beyond the contract; the implementation PR follows the normal queue path. S071 is the next eligible sprint.

Update 2026-11-25: implementation in branch `feat/s071-deployment-identity-contract` (base main `0ad368b6`), on Billy's word 2026-11-25 ~00:33 EST ("Start the next tasks that are not blocked"). `/health` now reports `environment` from `VERCEL_ENV`; the web staging-runtime-identity endpoint now reports `environment: "preview"`; canonical contract `app/scripts/beta-evidence/lib/deployment-identity-contract.mjs` verifies commit, environment, backend host, and data-plane identifier from the deployment (fail-closed, production refused, no secret or env inventory fetched), consumed by the S059/S068/S069 identity gate and the staging orchestrator correlation. S071 moves to `IN_REVIEW` on merge; live non-production evidence (real preview/staging deployment + negative mismatched-SHA run) still owed after merge + staging promotion. No sprint is READY while S071 is IN_REVIEW; S072 stays PLANNED until S071 leaves IN_REVIEW.

Update 2026-11-25 (post-merge): implementation merged as PR #1096 (squash `f1cf85f0`, head `8a8fd229`); follow-up docs PRs #1099 (`820985dd`, post-merge follow-up risks) and #1100 (`d3054357`, merge validation) also merged. S071 stays `IN_REVIEW`; live evidence still owed after staging promotion (re-promotion 11 reached staging `e99b0c89` git-side, but Vercel created no deployments for it — parent-owned; staging still serves `6b1bc94f`).

Update 2026-11-28: positive live evidence PASSED — Beta Evidence workflow run 46212824726 (manual dispatch from main `0d026822`, mode preflight, target staging, conclusion success): commit `e99b0c89737f249a8324a7c12206bfc470987fbd`, environment `staging`, backend host `tradeos-costbook-git-staging-billykshowalters.vercel.app`, data-plane ref `qfbgdkbamfaasmtjfyru`; negative fail-closed evidence PASSED 6/6 on 2026-11-25 (T1–T6), plus the T7 positive unchanged check. S071 is DONE (governance PR #1184, founder's word 2026-11-28 ~20:51 EST); S072 is READY — the next eligible sprint.

## S072 readiness — READY 2026-11-28, record repaired 2026-11-29

Governance PR #1184 (2026-11-28) promoted S072 to `READY` when S071 reached `DONE`, but recorded no plan, no readiness contract, and no Bible or Command Center section, and left the backlog's "Next Eligible Sprint" tail stating S072 is `PLANNED` and S071 is `IN_REVIEW`. A governance-only readiness repair from current `main` `a7fd847f` (2026-11-29, 03:00 sprint runner) completes the record per protocol rule 3 before any implementation: sole dependency S071 is `DONE` (PR #1096 + live evidence run 46212824726 and negative 6/6); live overlap rechecked 2026-11-29 found the sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold) and no S072 branch or lane. S072 extends the existing `/ready` checks and adds a deployment-time migration-head gate per `docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md`: the runtime contract check generalizes the hardcoded 15-pair schema list into the frontend-critical contract derived from the S051 connection matrix, and a build-time manifest of the 93 tracked migration folders is compared against the target ledger through the existing privileged path — the runtime role cannot read `public._prisma_migrations` by design (proven in `app/tests/rls.integration.ts`), so the migration-head comparison cannot be a runtime query. No migration is applied, rolled back, or reordered (S046 owns the runbook); no runtime-role ledger access is widened; no secret is handled. S072 is the next eligible sprint; implementation follows in a separate branch after the repair PR merges.

Update 2026-11-30: implementation in branch `feat/s072-schema-drift-readiness-gate` (base main `54f2f7aa`) — `/ready` now probes the 34-pair frontend-critical contract (the list held 13 pairs, not 15, and the inventory is 92 folders, not 93; both counts corrected in the plan and derivation record), a build-time migration manifest with a CI freshness check, and the shared manifest-vs-ledger comparison generalized into the staging orchestrator and staging deploy workflows and added to the production promotion path as a pre-deploy gate plus strict post-deploy verification. Evidence: health unit tests 12/12, script tests 14/14 + 4/4 + 5/5, disposable-PostgreSQL integration 5/5 (subset → `not_ready` with 31 missing columns listed; pending names listed; rolled-back recovery accepted; applied-untracked/unfinished fail closed; fully applied → `ready` through the runtime role). No migration applied/rolled back/reordered; no runtime-role access widened; no secret handled. S072 is DONE: Implementation PR #1186 merged 2026-11-30T09:46:50Z as squash `8de6b7e6` (head `71ed200b`, base main `54f2f7aa`); 37/37 exact-head checks green, 0 unresolved threads, CodeRabbit review dismissed after the TLS + missing-ledger repair (commits `ff1a5df6`, `71ed200b`). Live staging `/ready` evidence still owed after staging promotion.

## S048 readiness — READY 2026-11-27

Governance-only readiness promotion from current `main` `f9b2262a` on the founder's decision (beta starts Dec 1 with 1 outside contractor, Mike Lockler — Billy's word 2026-11-26 ~21:33 EST, contractor named ~21:58 EST). S048 has one dependency — S047, `DONE` through merged PR #397; live overlap rechecked 2026-11-27 found no competing lane (open PRs #1158 Athena alert email delivery and draft #1148 Figma token/component drift audit, both disjoint scope; no S048 remote branch). S048 prepares and executes controlled onboarding for the one named beta contractor — onboarding checklist, support path, feedback capture, and rollback plan — per `docs/architecture/S048_BETA_TENANT_ONBOARDING_PLAN.md`, using the existing S047 smoke suite, Beta Evidence harness, and invited-beta runbook. No second tenant, no rollout-date change, no migration, role/permission, auth/RBAC/RLS policy, or production change is authorized by this promotion; no launch approval (S050 owns it). S048 is the next eligible sprint.

## S048 implementation — IN_REVIEW 2026-11-28

Implementation from current `main` `355f0ff3`, branch `feat/s048-beta-tenant-onboarding`. Documentation/operations only, no code change: the five S048 artifacts in `docs/operations/` (onboarding checklist with 18 ordered steps and owner + evidence per step; support path — founder is support owner, hello@404tradeos.com / 812-562-8504, business-day triage, no faster SLA confirmed; feedback capture — governed GitHub issue queue, business-day triage, 7-day expansion window; rollback plan — production-SHA target, triggers, stop-invitations/export/suspend/revoke procedure, no bulk delete, no code rollback across incompatible schema; execution record with founder-owned fields marked PENDING). Merged as PR #1172 (squash `aabe94af`, 2026-11-28 03:28:31 EST). Note: the squash commit message still says "16 ordered steps" (first-commit text); the landed docs carry 18 steps after the review-fix commit — message quirk only, content is correct. Review findings verified against current code and repaired on the head: production provisioning gated on the founder's GO/CONDITIONAL GO for the exact release; step 6 requires the `rc-smoke.yml` + `beta-evidence.yml` `mode: full` dispatches; Supabase Auth identity + password-reset credential step before provisioning; verified suspension action named (`PATCH .../members/:membershipId` `{"status": "disabled"}`, blocks login + refresh, 1-hour access-JWT window stated). Live deployment evidence verified 2026-11-28 ~03:02 EST: production API serves `355f0ff3` (= current `main`), `/ready` green, DB project `kssaceuetdjwfqnbzhly`, schema ok; staging serves `e99b0c89` (environment `preview`) — correcting the earlier "staging still serves `6b1bc94f`" note. S048 moves to `IN_REVIEW` on merge; full acceptance still owed — the Dec 1 onboarding execution and the founder-only confirmations (contractor business name/contact, consent/limitations/data policy, support-contact confirmation, retention/deletion policy, rollback-target approval). No sprint is READY while S048 is IN_REVIEW; S046 stays PLANNED (S039/S045 BLOCKED), S072 stays PLANNED (depends on S071, IN_REVIEW), S050 stays PLANNED (depends on S048, IN_REVIEW, not DONE).

## S074 completion — DONE 2026-12-20

S074 is DONE: implementation PR #1472 merged as `345e7807` (2026-12-19); the retained-evidence gate closed 2026-12-20 via the CI-generated secret-rotation workflow (Billy approved; values generated and masked in-job, never seen by agents or humans, per `docs/SECRET_ROTATION_RUNBOOK.md`) — staging sealing key run 50688624187, production sealing key run 50689138533, `CRON_SECRET` production+GitHub sync run 50689437060, all SUCCESS, after fix PR #1501 (merged as main `1acb36c4`) made the rotation confirm the Vercel upsert by `updatedAt` advance. Staging redeployed at `ab861af1` (alias repointed, `/ready` 43) and the retained synthetic staging proof PASSED: team invite 201, password reset 200, portal access 201, all three `email_outbox` rows `sent` with provider message IDs and sealed payload cleared, no plaintext. Production redeployed after each rotation (`/ready` 43); manual dispatch run 50689763787 returned `status ok, skippedConfiguration false` and the first post-sync scheduled run 50691002487 (2026-12-20 22:51 UTC) succeeded; observed scheduled spacing is not yet 10 minutes (GitHub schedule delivery is sparse), so cadence spacing remains to be observed. First rotation needed no PREVIOUS-key drain (prior values were invalid format, nothing sealed under them). No customer records touched; synthetic staging fixtures only.

## S068 completion; S069 document-bundle defect — 2026-12-21

S068 is DONE: dedicated run 50751075881 PASSED on staging `d1614bf2` (all stepPaths ui, four viewports, identity pre/post match; P1/N4 BLOCKED, N5 NOT-APPLICABLE, GAP-3 not claimed). S069 evidence exposed a product defect: closeout document 500s in deployed functions because `modules/documents/frame.css` was not in the Vercel `includeFiles` bundle (ENOENT) — repaired in #1529; staging promotion `7a692a30` pushed with the nine-file delta exact, deployment guard-bound at last check. S069 stays IN_REVIEW until a retained PASS at the promoted staging SHA. Beta posture unchanged: founder dogfooding only.

## S054 completion + S058 readiness — 2026-12-21

S054 is DONE: retained full `s054` Beta Evidence run 50747217800 PASSED 27/27 on staging `d1614bf2` (all viewports, tenant isolation incl. foreign proposal denial, exact SHA correlation) after implementation #1509 and evidence-script repair #1514; no product defect. S058 promoted READY (deps S053/S054/S057 DONE) per `docs/architecture/S058_INVOICE_PAYMENT_CERTIFICATION_PLAN.md`; implementation (bounded `s058` evidence scenario) auto-started 2026-12-21, including a reproduced-defect repair: `CrmService.createPayment` now refuses payments on terminal (paid/voided) invoices and caps recorded payments at the remaining balance under the invoice row lock (concurrent final payment fails closed). S058 is not DONE until the retained full `s058` staging run passes. Beta posture unchanged: founder dogfooding only.

## S058 + S064 completion, S055 readiness — 2026-12-21

S058 is DONE: retained full `s058` Beta Evidence run 50906718544 PASSED on staging `977d6053` (full/staging/TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` updated) after implementation #1528 (`c4c11a56`, incl. terminal-payment/overpayment 409 repair). S064 is DONE: retained full `s064` run 50910693241 PASSED on the same staging SHA. S066 (run 50908133187) and S067 (run 50909342731) FAILED on evidence-script soft-navigation races; fixes local/unpushed (`fix/s066-field-landing-wait`) pending the deployment guard — both stay IN_REVIEW. S055 promoted sole READY (dep S054 DONE; decline/expiry certify-as-is) per `docs/architecture/S055_CONTRACT_SIGNATURE_CERTIFICATION_PLAN.md`; S060/S065 dependency-eligible but PLANNED behind it in backlog order. Beta posture unchanged: founder dogfooding only.

## S055 + S066 + S067 + S069 completion, S060 readiness — 2026-12-22

S055 is DONE: retained full `s055` Beta Evidence run 50990812058 PASSED on staging `88d3c81e` (contains main `2973c5ed` incl. #1543 portal POST proxy repair; full/staging/TEST Org, exact SHA correlation, Overall PASS all viewports). S066 is DONE: retained full `s066` run 50986259447 PASSED on staging `7dd167a4`. S067 is DONE: retained full `s067` run 50997208519 PASSED on staging `08b356fc` (contains #1544; run 50996185161 canonical-768 capture flake recorded honestly, retry passed). S069 is DONE: retained `s069` run 50998709424 PASS on staging `08b356fc` (12 viewports, 19 cases, 2 contract-named BLOCKED — P1 technician-session resolve, N6 wrong-role identity; manager resolve certified, technician carve-out DB-proven; same disposition as S068). S060 promoted sole READY (deps S051/S052/S056/S058 DONE) per `docs/architecture/S060_TODAY_COMMAND_BOARD_CERTIFICATION_PLAN.md`; S065 dependency-eligible but PLANNED behind it in backlog order. Beta posture unchanged: founder dogfooding only.

S060 implementation auto-started 2026-12-22: bounded `s060` Beta Evidence scenario (29 checks) reusing the S056 technician/foreign-job fixtures with no new secret, per `docs/testing/S060_TODAY_COMMAND_BOARD_EVIDENCE.md`. S060 is not DONE until the retained full `s060` staging run passes after merge + staging promotion; independent source failure and the stale-proposal positive leg are recorded as exact gaps in the scenario report. Beta posture unchanged: founder dogfooding only.

## S081 completion, S094 readiness — 2026-12-23

S081 is DONE: retained full non-production `s081` Beta Evidence run 51391296361 PASSED Overall on staging `2099044a` (full/staging/synthetic TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched) after implementation #1571 (`c7020093`, ADR-009, migration `20261223160000_add_organization_pricing_policy`, manifest 109) and staging migration run 51388207672, with one gap-exact not-exercised record retained verbatim (`prior-suggestion-not-restorable` — same-SHA service-test proof; see backlog S081 Evidence). Dec 11 preserved: fresh estimates 0%, never auto-apply, explicit apply snapshot. Production migration approval remains Billy's click (with S077 production migration + production operator-controls flag). S094 promoted sole READY (dependencies S052/S053/S054/S055/S056/S057/S058/S059/S060/S076 DONE; overlap `NEW_WORK_REQUIRED`) per `docs/architecture/S094_CRITICAL_WORKFLOW_PERFORMANCE_BUDGETS_PLAN.md`: per-journey p50/p95 budgets over the S076 registry plus Costbook cold/concurrent and rendered loading budgets, synthetic fixtures only, explicit failure thresholds and per-budget regression ownership, never loosen an S076 budget to pass, no vendor/spend/paging/production load. Correction: S097 was previously named next behind S081; S094 is lower-numbered and dependency-eligible, so S097 is next behind S094 (S102 also eligible but PLANNED). Beta posture unchanged: founder dogfooding only. S094 implementation auto-started 2026-12-23 on `feat/s094-critical-workflow-performance-budgets` (budget registry in `app/backend/slo.ts` published as `/ready` `slo.performanceBudgets`, bounded `s094` Beta Evidence scenario; local commit first under the deployment guard — push, staging promotion, and retained `s094` evidence remain before DONE).

## S077 completion, S081 readiness — 2026-12-23

S077 is DONE: retained full non-production `s077` Beta Evidence run 51303449186 PASSED Overall on staging `19b67d57` (full/staging/synthetic TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched) after implementation #1568 and scenario #1569, with five gap-exact not-exercised records retained verbatim (pending dispatch-now, Athena dead-letter replay, supplier rerun target, audit HTTP-observability, flag-off 404 — same-SHA test proof each, S068/S069 precedent). Production migration + production mutation-flag enablement remain Billy's clicks; mutations default-off in production. S081 promoted sole READY (dependencies S053/S058 DONE; overlap `NEW_WORK_REQUIRED`) per `docs/architecture/S081_PERSISTED_ORGANIZATION_PRICING_POLICY_PLAN.md`: versioned org pricing policy, one active effective-dated version, never auto-apply (Dec 11 preserved), applied snapshot, append-only audit, additive schema only, ADR-009 required. S081 implementation auto-started 2026-12-23 from main `f26be33a` on `feat/s081-persisted-org-pricing-policy` including the bounded `s081` Beta Evidence scenario (exact SHA correlation, synthetic TEST Org, existing technician/foreign fixtures, pre-run governing policy restored at scenario end); staging promotion, staging migration, and retained `s081` evidence remain before DONE, production migration click remains Billy's. S097 next behind it in backlog order; S102 dependency-eligible but PLANNED. Beta posture unchanged: founder dogfooding only.

## S076 completion, S077 readiness — 2026-12-23

S076 is DONE: retained full non-production `s076` Beta Evidence run 51287476172 PASSED on staging `7fb64911` (full/staging/synthetic TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched, Overall PASS; `/ready` `slo` block covers 7 journeys) after implementation #1561, scenario #1565, and capture-race repair #1566 — first evidence run 51283767147 failed on the canonical 768 finalize race with the S076 step skipped, no S076 defect, no assertion weakened. Athena staging test-alert run 51282657421 succeeded with the TEST email verified in hello@404tradeos.com 2026-12-23 03:06 EST. S077 promoted sole READY (sole dependency S076 DONE; overlap `NEW_WORK_REQUIRED`) per `docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`: org-scoped owner/admin inspect plus guarded replay/dispatch-now/rerun, terminal email never resent, run ledger and append-only operator audit, additive schema only, ADR-009 required. S081 next behind it in backlog order; S097/S102 dependency-eligible but PLANNED. Beta posture unchanged: founder dogfooding only.

## S065 completion, S076 readiness — 2026-12-22

S065 is DONE: retained full non-production `s065` Beta Evidence run 51231358501 PASSED on staging `719fed86` (full/staging/TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched, Overall PASS) after implementation #1554, scenario #1555, and scenario-script repair #1558 — first retained run 51207739945 failed on the wrapping-label select locator, a scenario-script defect, no product defect, no assertion weakened. S076 promoted sole READY (dependencies S060/S071 DONE) per the backlog readiness contract; S081/S097/S102 dependency-eligible but PLANNED behind it in backlog order. Beta posture unchanged: founder dogfooding only.

## S060 completion, S065 readiness — 2026-12-22

S060 is DONE: retained full non-production `s060` Beta Evidence run 51102904519 PASSED 29/29 on staging `10352069` (full/staging/TEST Org, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched) after scenario #1547 and scenario-script repairs #1548/#1549/#1550/#1551 — all scenario-script defects, no product defect, no assertion weakened; failed runs 51016349725/51017430544/51029851349/51087472064/51093746967 recorded in S060 Evidence. S061 stays `IN_REVIEW` (release-certification prerequisite S060 now DONE; flips only on its own retained structural evidence per S062/S063 precedent). S065 promoted sole READY (dependency S064 DONE, prerequisite S053 DONE) per `docs/architecture/S065_PROJECT_PLANNING_TAKEOFF_MVP_PLAN.md`; S076 dependency-eligible but PLANNED behind it in backlog order. Beta posture unchanged: founder dogfooding only.

## S053 completion + S054 readiness — 2026-12-20

S053 is DONE: retained full `s053` Beta Evidence run 50698075151 PASSED on staging `34604938` (all viewports, 108/108 assertions/viewport, tenant isolation incl. foreign Athena denial, exact SHA correlation) after evidence-script repairs #1505/#1506/#1507 merged; no product defect. S054 promoted READY (deps S052/S053/S059 DONE) per `docs/architecture/S054_PROPOSAL_CUSTOMER_ACCEPTANCE_CERTIFICATION_PLAN.md`; auto-start implementation. Beta posture unchanged: founder dogfooding only.

## S057 completion — DONE 2026-12-20

S057 is DONE: retained full non-production `s057` Beta Evidence run 50688110226 PASSED 30/30 on staging `ab861af1017101814cbdc5edd3b4388e54be1be3` (contains main `9de4e753`) against the synthetic TEST Org — assigned-only technician visibility, readable job context at 390/768/1440, lifecycle success from eligible states and 409/400 refusals from ineligible ones, visible Field UI pause refusal, attributable field note, retry safety, one audit event per transition, unassigned/cross-tenant denial, technician manager-action 403 matrix, owner visibility, and completed Field context at 390/768. Three preceding runs failed on evidence-script defects only (route-announcer alert selector #1497, note-id read #1498, CSS-uppercased completion label #1499); each repair merged at the bar with contract tests and staging was re-promoted with the nine-file delta preserved before the passing rerun. Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

## S061/S062/S063 evidence vehicles built — IN_REVIEW 2026-12-21

Bounded Beta Evidence scenarios `s061` (Today page structure), `s062` (Universal Create continuity), and `s063` (CRM lead/proposal-pipeline workspace) are built following the s064/s066/s067 pattern: per-scenario capture modules over shared `lib/scenario-session.mjs` (plus `lib/foreign-project.mjs` positive control), workflow/runner/capture/validator wiring with exact SHA correlation forced, contract tests with real innerText-shaped fixtures (CSS-uppercased eyebrows, CRM whole-dollar vs Today cent-exact invoice balance, scoped locators for repeated labels), and contracts in `docs/testing/S061_TODAY_PAGE_EVIDENCE.md`, `docs/testing/S062_UNIVERSAL_CREATE_EVIDENCE.md`, and `docs/testing/S063_CRM_PIPELINE_EVIDENCE.md`. Existing foreign-project/foreign-owner fixtures are reused for all three and the S056 technician for `s062`; no new secret, schema/migration, role/permission, auth/RBAC/RLS, or production change. Dispatch order: `s063` first (S052/S054 DONE), then `s062` (S058 prerequisite DONE; flip waits its own retained evidence), then `s061` (S060 prerequisite DONE; flip waits its own retained structural evidence). Rebased onto main 2026-12-23. All three sprints remain `IN_REVIEW`: DONE requires a retained full staging PASS at the exact deployed SHA per scenario, dispatched sequentially (shared TEST Org). Beta posture unchanged: founder dogfooding only.

## S064/S066/S067 evidence vehicles built — IN_REVIEW 2026-12-21

Bounded Beta Evidence scenarios `s066` (mobile job action workspace), `s067` (scheduling and visit continuity), `s064` (embedded assembly picker), and `s065` (project planning and quantity takeoff) are built following the s056/s057 pattern: per-scenario capture modules over a shared `lib/scenario-session.mjs`, workflow/runner/capture/validator/isolation wiring with exact SHA correlation forced, contract tests with real innerText-shaped fixtures, and contracts in `docs/testing/S066_MOBILE_JOB_WORKSPACE_EVIDENCE.md`, `docs/testing/S067_SCHEDULE_VISIT_CONTINUITY_EVIDENCE.md`, `docs/testing/S064_ASSEMBLY_PICKER_EVIDENCE.md`, and `docs/testing/S065_PROJECT_TAKEOFF_EVIDENCE.md`. Existing S056 technician and foreign-tenant fixtures/secret names are reused; no new secret, schema/migration, role/permission, auth/RBAC/RLS, or production change. Certification prerequisites are satisfied (S057, S056, S053, and S053 DONE respectively). All four sprints remain `IN_REVIEW`: DONE requires a retained full staging PASS at the exact deployed SHA per scenario, dispatched sequentially after the in-flight S054/S068/S069 sequence clears staging. Beta posture unchanged: founder dogfooding only.

## S057 implementation — IN_REVIEW 2026-12-20

Implementation from current `main` `dcbf1b7a` on Billy's word ("Start 57"), branch `feat/s057-mobile-field-execution-certification`; overlap `NEW_WORK_REQUIRED` (zero open PRs, no S057 branch/lane). Bounded `s057` Beta Evidence scenario over the implemented field contract: `s057-field-evidence.mjs` (30 checks — assigned-only visibility incl. Field deep-link hiding, readable job context at 390/768 with 1440 extra, lifecycle actions succeeding from eligible states and refused 409 from ineligible states, pause-reason 400, attributable field notes, repeated/stale retry safety, exactly one audit event per transition, unassigned/cross-tenant invisibility and non-actionability, technician manager-action 403 matrix, owner/technician role separation), tenant-isolation foreign-job field-action/note probes, validator and workflow wiring with exact SHA correlation, Beta Evidence contract tests, and focused jobs lifecycle/service/controller tests. S056 synthetic technician/foreign-tenant fixtures and secret names reused unchanged; no new lifecycle state, schema/migration, role/permission, auth/RBAC/RLS, offline, or production change. S057 was `IN_REVIEW` at implementation; the retained staging run has since passed 30/30 and S057 is DONE (see S057 completion above). Beta posture unchanged: founder dogfooding only.

## S057 readiness — READY 2026-12-20

Governance-only promotion from current `main` `8b687c23` (2026-12-20 03:00 sprint runner). S056 is DONE (retained `s056` run 50551630512 PASSED 20/20 on staging `efe08088`, recorded by PR #1491); S074 is `IN_REVIEW` (implementation merged as PR #1472; retained synthetic staging evidence owed). S057 — Mobile field execution certification — is promoted `PLANNED` → `READY`: sole dependency S056 DONE, the only promotable sprint (exhaustive dependency check over every `PLANNED` sprint); live overlap rechecked 2026-12-20 found zero open PRs, no S057 branch or lane. S057 certifies the implemented contract (Job lifecycle in `app/modules/jobs/lifecycle.ts`, field routes incl. notes and assigned task status, assignment-scoped Field workspace; S032/S056/S066 already landed the behavior) via a bounded `s057` Beta Evidence scenario per `docs/architecture/S057_MOBILE_FIELD_EXECUTION_CERTIFICATION_PLAN.md`, retained at 390/768. No schema/migration, lifecycle, role/permission, auth/RBAC/RLS, offline, or production change is authorized by this promotion. S057 is the next eligible sprint; implementation is the next lane.

## S056 completion — DONE 2026-12-19

S056 is DONE: retained full non-production `s056` Beta Evidence run 50551630512 PASSED 20/20 on staging `efe0808854dd48e5f2ee91284491dda91409e3f1` (contains main `56367a31`) against the synthetic TEST Org — job creation with service address, schedule/assignment, deterministic conflict preview, conflicting-schedule 409, accept/decline, technician 403 and unassigned-job boundaries, reschedule persistence, dispatch, Dispatch/Field visibility at 1440/768/390, and foreign-job denial. Run 50548058839 had failed the 390px Dispatch responsive gate (scrollWidth 485) on the mobile work-queue card's missing `min-w-0`; PR #1490 repaired the grid-item pattern and staging was promoted with the nine-file delta preserved before the passing rerun. Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

## S052 completion and S056 readiness — READY 2026-12-18

Governance-only promotion from current `main` `355dcd3e` (2026-12-18 03:00 sprint runner). S052 is DONE: retained full non-production `s052` Beta Evidence run 50249491463 PASSED on staging `426350f4` (admin + inactive-membership denial, tenant isolation, 1440/1024/768/390 capture, artifact validation, credential scan), after PR #1466 (owner-or-admin evidence amendment, Billy's choice) and the reversible disabling of the older synthetic "Beta RC S052" org membership that won org resolution. S056 — Project-to-job scheduling and dispatch certification — is promoted `PLANNED` → `READY`: sole dependency S052 DONE, lowest-numbered promotable sprint (S046 BLOCKED deps, S050/S054 `IN_REVIEW` deps); live overlap rechecked 2026-12-18 found sole open PR draft #1452 (disjoint), no S056 branch or lane. S056 certifies the implemented contract (`Job`/`JobAssignment`, `app/modules/jobs/`, jobs/schedule routes incl. `/conflicts`, Dispatch + Field workspaces; S029–S034 and S067 already landed the behavior) via a bounded `s056` Beta Evidence scenario per `docs/architecture/S056_PROJECT_JOB_SCHEDULING_DISPATCH_CERTIFICATION_PLAN.md`. No schema/migration, lifecycle, role/permission, auth/RBAC/RLS, or production change is authorized by this promotion. S056 is the next eligible sprint; implementation is the next runner's lane. S059 (`IN_REVIEW`) remains the sole outside-beta evidence gate.

## S074 implementation — IN_REVIEW 2026-12-18

Billy decided the S074 bearer-material question Dec 18: dedicated sealing key (`EMAIL_OUTBOX_SEALING_KEY`, AES-256-GCM, `seal_key_id` rotation), placed by Billy himself in staging (Preview/staging) and production on `tradeos-costbook` (distinct values per environment); agents never generate, read, place, or print it. Implementation branch `feat/s074-durable-email-outbox` from main `25c01f31`: transactional `email_outbox` in the issuance transaction, stable provider Idempotency-Key with no re-issue-on-retry, S038 bounded retry/dead-letter, #927 journal correlation inside completion, forced RLS insert-only + `tradeos_private` SECURITY DEFINER dispatch (no switchable GUC), immediate dispatch plus daily cron backstop with the daily-cron vs 30-minute reset-TTL gap documented. Names-only check Dec 18: key absent in all environments, so the PR is held do-not-merge until Billy places it (issuance fails closed without it by design) and S074 stayed `IN_REVIEW` until the retained synthetic staging evidence passed (see S074 completion above). No sprint is currently `READY`.

## S059 completion and S074 readiness — READY 2026-12-18

Governance-only promotion from current `main` `7eb45800` (2026-12-18, Billy: "Continue TradeOS"). S059 is DONE: amendment PR #1468 merged as `f5d33b1a`, staging promoted to `72c5ec6e`, full browser-evidence run 50258352150 PASSED 23/23 with 0 blocked (A4/B6/E4 included), recorded by PR #1470 (`9191ddec`). With S052 also DONE, both outside-beta evidence gates are closed; the beta GO decision remains Billy's. S056 is `IN_REVIEW` (implementation merged as PR #1469; retained `s056` evidence run owed before DONE after technician + foreign-job fixture provisioning). S074 — Durable authentication and portal email delivery — is promoted `PLANNED` → `READY`: sole dependency S059 DONE, lowest-numbered promotable sprint (S046 BLOCKED deps, S050/S054/S055/S057/S058/S060/S065/S070 `IN_REVIEW`/`PLANNED` deps); live overlap rechecked 2026-12-18 found sole open PR draft #1452 (disjoint), no S074 branch or lane. S074 bounds a transactional outbox or approved equivalent for team-invitation, password-recovery, and portal-access email — idempotent dispatch, bounded retry/dead-letter per S038, durable #927 journal correlation, redaction with no plaintext bearer retention, safe provider failure — per `docs/architecture/S074_DURABLE_AUTH_PORTAL_EMAIL_DELIVERY_PLAN.md`. Issue #927's P1 journal-RLS disposition, signed staging webhook acceptance, and production webhook activation stay gated and are not decided here; no production webhook/SMTP enablement, secret, suppression activation, or auth-policy change is authorized by this promotion. S074 is the next eligible sprint; implementation is the next lane.

## S048 promotion check — BLOCKED 2026-11-25

Readiness-promotion check run by the 03:00 sprint runner on main `106f729e`: S048 is the first PLANNED sprint with satisfied dependencies (S047 DONE, PR #397); live overlap found no S048 lane (only open PRs are lane-owned drafts #1090/#1091, disjoint scope; no S048 remote branch). Promotion is BLOCKED on the unresolved founder decision — select beta tenants and rollout date — which the protocol stop condition bars promoting past. S048 stays PLANNED until Billy makes that decision; S046 stays PLANNED (S039/S045 BLOCKED) and S072 stays PLANNED (depends on S071, IN_REVIEW).

Re-check (2026-11-26, 03:00 sprint runner, main `4f51fa84`): dependencies still satisfied; live overlap rechecked — the only open PR is draft #1121 (Today Needs You filter reset, disjoint scope); #1090 and #1091 have since merged; no S048 remote branch or live S048 lane exists. The founder decision is still unresolved — promotion remains BLOCKED; S048 stays PLANNED. No sprint is READY; next eligible sprint NONE.

Update 2026-11-27: the founder decision is resolved (beta starts Dec 1, Mike Lockler) and S048 is promoted to READY by governance-only PR; see the S048 readiness section above. S048 is the next eligible sprint.

Update 2026-12-21: founder confirmations approved by Billy ~00:40 EST (business 404 TradeOS; contact/support hello@404tradeos.com; consent/data policy, retention/deletion, rollback target recorded in the execution record). Dec 1 founder-as-tester onboarding executed in fact; Dec 18 posture founder dogfooding only, outside beta HOLD. S048 stays IN_REVIEW pending a passing `rc-smoke.yml` dispatch queued behind S054/S068/S069 evidence.

Update 2026-11-30: tester CHANGED — Billy is the Dec 1 tester himself (founder's word 2026-11-28 ~20:01 EST, tap "Just me instead of Mike"), in a fresh isolated contractor account (email recorded privately by the founder); Mike Lockler's onboarding is deferred, not cancelled — he is first in line for the outside-contractor proof (Gate B), which stays open until a real outsider onboards. S048 stays IN_REVIEW; the Nov 26/27 record naming Mike as the tester is superseded.


Costbook Data Foundation (merged 2026-10-04): founder-authorized non-numbered PR #628 landed on `main` as `8d37fdbe146a4b45c40c1d58a4c1e5678eee14cf`, extending the existing Costbook supplier-evidence, canonical-key, BLS research-candidate, forced-RLS, Assembly, and Estimate snapshot boundaries. It does not create a second Costbook or change the numbered-sprint selector.

Costbook supplier-evidence review continuation (2026-10-05): founder-authorized non-numbered branch `feat/costbook-supplier-evidence-review` adds the missing authenticated review surface over the already-merged regional supplier evidence and canonical-match contracts. PR #531 is merged, so it is no longer S082's blocker; S082 remains `BLOCKED` on its explicit S073 dependency. This continuation may show observations and record manager-reviewed canonical identity only; it must not promote supplier observations into `Material.unitCost`, reprice Estimates, add a parallel pricing store, or change numbered-sprint selection.

S063 implementation merge (2026-10-03): PR #631 merged as `b25988a11a3a4b62551f5bc3091f5fd298da6684` and extends the existing /crm operating view so every loaded pipeline Project is reachable at mobile/desktop widths and loaded follow-ups show existing assignment and open the Project Tasks tab. No new CRM lifecycle, persistence, backend, or proposal mutation is introduced. Exact-head Web/docs/governance checks passed; responsive browser, permission/tenant-negative, and refresh certification remain pending.

S062 implementation merge (2026-10-03): PR #629 merged as `6f6a0a6567c1413c837afc86b943c1c45f5f03e0` after exact-head Web/docs/governance checks. The created Customer opens its record and context-free Job intent continues through Project creation. S052/S056/S058 release certification remains separate. S063 is next for bounded continuity on the existing Project-backed Lead and derived CRM surfaces; no duplicate CRM persistence model.

S064 backlog reconciliation (2026-10-02): PR #520 merged on 2026-09-22 and PR #560's reviewed estimate-assist contract is on main. S064 is `IN_REVIEW`; its implementation merged as PR #624 (`8efb5f8d`, 2026-10-02). S053 remains `IN_REVIEW` and is still mandatory for release certification, but an external browser-evidence availability blocker no longer freezes the Phase 12 implementation lane.


Merge queue support (2026-10-01): `Native merge queue` consumes explicit
`status:merge-queue` consent once and enqueues an eligible exact head through
GitHub's protected native queue. The required Verify repository and Docs
consistency providers now support synthetic merge-group checks; group builds
run all product lanes. Live ruleset activation and a dedicated repository
token remain administrator setup, with automatic entry off until
`TRADEOS_MERGE_QUEUE_ENABLED=true`. Do not infer active queue enforcement from
the checked-in template or local boundary tests. Follow
[testing/MERGE_QUEUE.md](testing/MERGE_QUEUE.md) for the live trial and rollback.
This is operational maintenance, Sprint ID: NONE; sprint eligibility and
production/browser certification do not change.

Successor backlog: the 2026-09-22 vertical audit at `main`
`9a27682a575f6c8b13337a61e88cdd7b838dcfe2` confirms that the authenticated
frontend/backend seam is substantial and historically exercised, but the
current head is not beta-certified across every contractor/customer journey.
The audit and limitations are recorded in
`docs/reports/FRONTEND_BACKEND_VERTICAL_AUDIT_2026-09-22.md`. The Sprint Backlog
now owns S051-S100; S051 is `DONE` through merged PR #538, and S053's implementation is landed while its final browser certification remains `IN_REVIEW`. S064 is the active `IN_REVIEW` implementation sprint in PR #624 under the evidence-decoupling rule. S051 added an
executable action-to-route/permission/RLS/refresh/evidence matrix plus drift
validation. It does not certify rendered browser behavior or current-head
browser evidence, and must not repair application behavior or absorb later
vertical sprints.

S027 continuation: the Costbook browser-evidence lane now covers all nine routes
at all four required widths, visible keyboard focus, equipment mutations and
validation errors, and calculated pricing preview. Runtime Beta authentication
replaces the missing stored-session secret. Workflow run `#22` passed the live
evidence contract on `main` at `c7003f3`; its credential-scanned artifact
`#10042902412` was uploaded. S027 and S036 are complete; S036 implementation PR #476 merged on 2026-09-08. Production application of the index remains separately gated.

S049 (stale branch/PR/worktree retirement) is `DONE` as of 2026-09-12: a governance-only readiness promotion (PR #494, merged `0b6f98ad`) reconciled live GitHub state (open PRs #482, #489, #491, #492, #493; PR #470 closed unmerged) and classified 23 remote branches `SAFE_TO_DELETE` and 23 `REQUIRES_REVIEW`. The agent session's credentials could not delete remote refs, so the founder executed the deletions directly; this was independently confirmed against live `origin` state (all 23 gone, everything else untouched) before closing the sprint. The same reconciliation flagged `feat/stripe-connect-payments` (no open PR) and open PR #491 (`feat/stripe-billing-subscriptions`, a separate branch) as two related Stripe billing items still needing a founder decision.

## Purpose

This is the concise operating overview for TradeOS engineering. It does not replace the Bible, Current State, Sprint Backlog, Session Handoff, module contracts, ADRs, or research evidence.

Documentation-ownership note (2026-11-21): routine corrections to the sprint backlog or the startup protocol no longer force a Bible change in the same PR. A Bible edit still requires the backlog, this Command Center, and the handoff to be updated alongside it. The Bible remains the top of the authority hierarchy; this only stops the checker from demanding a Bible touch on every planning-doc correction.

Start with:

1. [TRADEOS_BIBLE.md](TRADEOS_BIBLE.md)
2. [CURRENT_STATE.md](CURRENT_STATE.md)
3. [SPRINT_BACKLOG.md](SPRINT_BACKLOG.md)
4. [SESSION_HANDOFF.md](SESSION_HANDOFF.md)
5. [agent-prompts/NEXT_SPRINT_PROTOCOL.md](agent-prompts/NEXT_SPRINT_PROTOCOL.md)

## Project identity and boundary

- `404 TradeOS` is the parent company and operating context.
- `TradeOS` is the contractor SaaS product in this repository.
- TradeOS remains one first-party monorepo. Focused agent workstreams such as Athena, Costbook, Estimator, Dispatcher, Field Tech, CRM, or Office Manager are execution-context boundaries, not separate repository boundaries.
- Athena is the reusable orchestration platform layer; domain business rules remain owned by their domains and register capabilities through explicit contracts.
- Existing `app/` and `web/` deployable boundaries remain authoritative during RC1 hardening. Do not move production code merely to match a target package layout.

## Current engineering phase

TradeOS is in `RC1 hardening`.

Verified implementation truth belongs in [CURRENT_STATE.md](CURRENT_STATE.md). Strategic sequencing belongs in [ROADMAP.md](ROADMAP.md). Executable numbered work belongs in [SPRINT_BACKLOG.md](SPRINT_BACKLOG.md).

## Hardening baseline landed 2026-08-12

The repository now has a stronger autonomous-maintenance safety envelope:

- **CI gatekeeper:** PR #172 merged as `cd9a960861e611956f7ff55d9704461b6586ae47`. Required verification includes Prisma schema validation, high-severity production dependency audits, backend typechecking/unit/Athena checks/build, live migration-path rehearsal and integration/RLS tests, frontend tests/lint/build, and tracked-source cleanliness.
- **Sensitive ownership:** PR #175 merged as `38232b19b3ca02de0856ffbf6ba1f6a798b5ca62`, adding `.github/CODEOWNERS` coverage for governance, auth/tenancy/RLS, schema/migrations, deployment, Athena foundation/security, and billing/payment surfaces.
- **Autonomous agent contract:** PR #177 merged as `25ce0817b8a87a068348496fca12bd32230bfaf9`, strengthening `AGENTS.md` while preserving repository governance as the controlling merge policy.
- **Production health surface:** PR #178 merged as `834fb3433604045a46dfe377df47fa08cee499d8`, separating dependency-free `/health` liveness from database-aware `/ready` readiness and adding structured readiness-failure logging.
- **CodeRabbit repository policy (reversed 2026-09-15):** PR #180 merged as `bdcc4bd1dcbf07abb38dd85a924786b6549040a3`, adding repository-level assertive review guidance with failed commit status when automated review cannot run. Its repository-level configuration (`.coderabbit.yaml`) was deleted on 2026-09-15 after its per-hour review-quota limits repeatedly left stale, uncleared `CHANGES_REQUESTED` reviews blocking otherwise-green, already-repaired PRs. Configuration removal does not by itself revoke the GitHub App's installation or repository access; until an organization administrator uninstalls it (see Known Limitations in the removal PR), it may continue to auto-review with its own default settings. The CI-required checks and manual/agent review in `AGENTS.md` and this document remain the authoritative merge gate regardless of whether the app is still installed.
- **API development toolchain:** PR #169 merged as `919beaaec3b08d92d268b3a8ac24f11842eb7a82`, advancing the backend development stack through TypeScript 6 and Jest 30 with explicit compatibility migrations and full App/Web/docs/live migration rehearsal validation.
- **GitHub Actions runtime:** PR #181 merged as `1d6120ad4598b60d3c14a91366cb73b2bf42bd48`, replacing stale #130/#131 with one governed update to `actions/checkout@v7` and `actions/setup-node@v7` while preserving the explicit TradeOS Node workload versions. Checkout call sites are maintained on v7.0.1 as of 2026-08-18; this patch maintenance does not alter the workload runtime matrix.
- **Artifact upload runtime maintenance:** PR #308 updates the authenticated RC smoke and S027 browser-evidence artifact publication steps from `actions/upload-artifact@v6` to `@v7`. Existing artifact names and directory paths remain unchanged, v7 direct-upload mode is not enabled, and no workflow permission/secret/trigger, explicit Node workload version, auth/RLS, schema, or TradeOS product-runtime behavior changes.
- **Artifact upload patch maintenance:** PR #1007 moves every `actions/upload-artifact` call site from v7.0.1 to v7.0.2 (SHA-pinned sites to `cf430e030ddbb5b0abf93d22962f4752f3646cd9`, tag-form sites to `@v7.0.2`). Existing artifact names and directory paths remain unchanged, v7 direct-upload mode is not enabled, and no workflow permission/secret/trigger, explicit Node workload version, auth/RLS, schema, or TradeOS product-runtime behavior changes.

These changes improve evidence for low-risk automated repair. They do not grant autonomous authority over migrations, auth/RLS policy, destructive data operations, secrets, billing, major architecture, or other protected decisions.

## Current numbered-sprint state

- S001-S010 are complete where the backlog records merged evidence; S006's lifecycle inventory merged in PR #95 as `5e59880aba24acbe943b03d1a34aa787cb7db801`, S007 Project lifecycle normalization merged in PR #261 as `e736bb6b92ce00441f2e0863ef3c4d34174571be`, S008 Estimate lifecycle normalization merged in PR #264 as `dee5f98f0b46e98782b887fca80a63e55800cd65`, S009 Proposal lifecycle normalization merged in PR #267, and S010 Contract lifecycle normalization merged in PR #276 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`.
- S011 Invoice lifecycle normalization is `DONE`: PR #283 merged 2026-08-24 as `6ca838d39d170fe520e16141e6e5213188f6d5f8`, and separate completion evidence records the shipped behavior. Its bounded slice owns backend payment reconciliation correctness and paid follow-up exclusion. Overdue and partially-paid remain derived, payment-entry UI expansion is deferred, and no schema/status/portal/billing redesign or unrelated Invoice mutation repair was included.
- S012 Job lifecycle normalization is `DONE`: readiness PR #285 merged as `5264ad84202d832a93ba0a73cb2b291bd0965d46`, implementation PR #286 merged as `403d84cb6187b59cf468802977a19fbc847ce314`, and separate completion evidence records the exact-head CI and PostgreSQL/RLS verification. The implementation centralizes the existing transition contract, preserves `on_site -> completed`, and keeps existing Job statuses, assignment/conflict and role boundaries, forced RLS, activity/required-event behavior, completion/readiness metadata, and request-scoped transactions. Dispatch attention remains derived. No Job schema/status expansion, generic status patch, Dispatcher redesign, automatic invoice creation, billing change, Project-to-Job redesign, unrelated concurrency repair, or later sprint work shipped.
- S010 is `DONE`. The implementation normalizes `toDTO()` to return canonical `sent` for stored `pending_signature`, confined to `app/modules/contracts/service.ts`. No Contract schema migration, default change, or `sign()`/`void()` guard change was made; persisted status remains `pending_signature` — see `docs/architecture/S010_CONTRACT_LIFECYCLE_PLAN.md`.
- S013 is complete: PR #30 merged as `2d80214a99b476e9a271c04fbe8a608eb80b3883`.
- S027 is `DONE`. PR #257 completed the bounded supplier-review concurrency repair and PostgreSQL-backed readiness evidence. PR #260 merged the standardized server-side catalog pagination/search/filter/sort contract. Workflow run `#22` passed all 36 authenticated route/viewport captures at 1440/1024/768/390px, including keyboard focus, equipment mutation/error states, pricing preview, deployment immutability, and credential scanning — see `docs/architecture/COSTBOOK_S027_READINESS.md` and `docs/SPRINT_BACKLOG.md`.
- S018 remains `DONE` for staff-session hardening. ADR-010 now authorizes the separate `/customer-portal/*` customer magic-link surface: one-time hashed access tokens, short-lived hashed sessions, customer/tenant checks, and a contract-only customer signing policy. This is implemented in the current portal lane without changing the canonical staff role model or legal-signature posture.
- S019 Portal proposal acceptance flow is `DONE` after implementation PR #296 merged on 2026-08-24 as `9291ccd58624326b1bb142d47d50f97f85b413e3`; exact-head Verify repository #1358 and the required docs/governance checks passed. The bounded implementation hardens the existing authenticated proposal review/view/accept/decline and audit/event boundary with organization-scoped conditional transitions, fail-closed competing mutations, and bounded portal action feedback. No customer identity, permission widening, RBAC/RLS redesign, schema, portal redesign, or later sprint work is authorized. See `docs/architecture/S019_PORTAL_PROPOSAL_ACCEPTANCE_PLAN.md`.
- S021 is `DONE` after implementation PR #299 merged on 2026-08-24 as `514c94900263744ac8cf498c6b06da336e097512`; completion-evidence PR #300 records the separate governance-only reconciliation. The bounded implementation presents existing invoice amount, recorded-payment aggregation, derived balance/partial/overdue/voided semantics, billing authorization, authenticated portal reads, and forced PostgreSQL RLS evidence. New payment processing, public payment links, ledger/money semantics, schema, auth, or RLS/RBAC changes remain forbidden. S020 is now `DONE` after implementation PR #322 and separate completion evidence; its founder/legal-signature boundary remains resolved by ADR-007. See `docs/architecture/S021_PORTAL_INVOICE_PRESENTATION_PLAN.md`.
- S014 is `DONE` through founder-decision PR #301 and ADR-006: Brand Studio is the canonical organization-brand source and Settings remains an adapter/administration surface. S015 is `DONE` through implementation PR #310 and completion evidence #312. S016 is `DONE`: implementation PR #314 merged on 2026-08-24 as `e1618db5926134d4cc6ec9b4c05fd754f4b2ca2b`; its separate governance-only completion evidence is recorded. S017 is `DONE` after implementation PR #317 and corrective PR #319; separate completion evidence is recorded. S020 is `DONE` after implementation PR #322 and completion evidence #323. S022 implementation PR #325 and focused coverage PR #328 are merged; its completion evidence is being recorded in the current bounded governance lane.
- S020's founder/legal boundary is resolved through ADR-007: implementation may remain authenticated in-app contract acceptance/signature evidence, without formal e-signature claims or new identity architecture. The S020 backlog wording and S021 readiness reference are reconciled to this accepted boundary.
- S024 is `DONE` through founder-decision PR #301 and ADR-008: metadata-first AI retention, 90-day default metadata retention, no raw content by default, tenant/actor isolation, secret exclusion, and reversible organization usage ceilings. S024 is a decision sprint; S025 owns later persistence implementation.

## Active engineering queue

S047 is DONE through implementation PR #397 and the completion evidence in `docs/architecture/S047_COMPLETION_EVIDENCE.md`; its bounded smoke-suite implementation requires no founder decision or product-runtime dependency. S043 is DONE through implementation PR #395 and `docs/architecture/S043_COMPLETION_EVIDENCE.md`. ADR-010 customer magic-link portal implementation PR #402 merged on 2026-08-28 as `9adb89e59e259adda037c9851657d0ea9f337a74`; completion evidence is recorded in `docs/architecture/ADR-010_COMPLETION_EVIDENCE.md`. Its public customer identity, scoped portal routes, replay/revocation controls, forced-RLS policy coverage, and customer contract attribution are complete; rendered-browser/deployment verification remains external and no beta-readiness claim is made. S051 is `DONE` through merged PR #538. S053 remains `IN_REVIEW` for scope-to-estimate browser certification, while S064 is active `IN_REVIEW` in PR #624; S039/S044/S045 and their dependent production operations remain blocked.

Prioritize existing authorized work before inventing new scope. S025, S026, S027, S028, S030, S031, S032, S033, S034, S035, S036, S037, S038, S040, S041, S042, S043, and S047 are DONE with merged evidence. S034 completion evidence is recorded in `docs/architecture/S034_COMPLETION_EVIDENCE.md`; S035 completion evidence and final status reconciliation are recorded in `docs/architecture/S035_COMPLETION_EVIDENCE.md` and PR #384; S037 completion evidence is recorded in `docs/architecture/S037_COMPLETION_EVIDENCE.md`; S038 completion evidence is recorded in `docs/architecture/S038_COMPLETION_EVIDENCE.md`; S043 completion evidence is recorded in `docs/architecture/S043_COMPLETION_EVIDENCE.md`; S047 completion evidence is recorded in `docs/architecture/S047_COMPLETION_EVIDENCE.md`. S036 is now DONE after PR #476 merged; S044/S045 remain blocked on production access.

The earlier S027 implementation slice PR #260 is merged. The 2026-08-18 cleanup resolved PR #240, #242, #243, #245, #246, #247, #249, and #250. The earlier 2026-08-16 queue (PR #217, #225, #226, #227, #229, #230, #231) is also fully resolved — #217, #225, #226, #227, #229, and #231 merged; #230 closed unmerged. PR #237, opened to record that earlier resolution, itself closed unmerged without landing its diff. The prior 2026-08-12 queue (PR #151, PR #128, PR #145/issue #144, issue #153) remains resolved as previously recorded. None of those older items is live overlap for the next lifecycle readiness assessment.

## Autonomous maintenance operating mode

Scheduled maintenance and repair agents follow `AGENTS.md`, the Next Sprint Protocol, and Repository Governance together.

Before any scheduled or agent-driven branch is created, agents must run the scoped [Autonomy Reconciliation Preflight](agent-prompts/AUTONOMY_RECONCILIATION.md) and record `EXISTING_WORK_FOUND`, `NEW_WORK_REQUIRED`, or `NO_ACTION_REQUIRED`. Only `NEW_WORK_REQUIRED` permits branch creation. The `npm run autonomy:reconcile -- --task "..."` helper gathers current Git/PR evidence and likely semantic overlap; agents still inspect the surfaced evidence before acting.

For a validated low-risk maintenance defect, the expected loop is:

**reconcile → reuse or classify new work → reproduce/validate → root-cause → repair → test → inspect diff → reconcile again → publish one focused PR → verify exact CI/review state → merge only when permitted → verify landed state**

Agents should advance an existing overlapping PR instead of creating duplicate work. Green CI is required technical evidence, not authority to merge protected changes.

### PR throughput discipline

Before expensive local verification or PR creation/update, run:

```bash
npm run pr:preflight -- --base origin/main
```

The preflight reports the exact changed paths, required owner docs, missing docs, and minimum relevant app/web verification lanes. `npm run pr:preflight:run -- --base origin/main` may execute those scoped checks after required documentation is present. This prevents predictable docs failures and unrelated local suites from becoming extra review cycles.

Once a PR exists, use one continuous repair loop rather than waiting for serial feedback rounds:

1. inspect required CI and every unresolved review thread on the current head;
2. treat deterministic, scoped automated-review findings as auto-fix candidates;
3. for automated-review findings with structured fix instructions, apply the proposed repair directly on the current PR branch, then inspect the resulting diff and verification evidence;
4. repair objective docs drift, formatting, lint/type errors, missing behavioral regression coverage, and other low-risk deterministic findings without a separate product-decision pause;
5. do **not** auto-apply findings that would change migrations/schema/data, authentication/authorization/RLS, billing/money semantics, major architecture, production trust boundaries, destructive operations, or other protected decisions;
6. resolve a review thread only after the fix is present and verified on the current head;
7. rerun only failed/relevant checks when GitHub supports it, while new commits naturally cancel superseded runs;
8. enable GitHub auto-merge when the PR is otherwise safe so the required ruleset remains the final gate instead of requiring another manual merge round trip;
9. finish the oldest/highest-value viable PR before opening competing work unless explicit priority says otherwise.

Regression tests should exercise the actual behavior/failure path whenever practical. Static source-text tests are appropriate only when the source shape itself is the intended convention; review (human or agent) should flag source-text substitutes for behavioral coverage.

The manual PR Maintenance workflow is the protected branch-currency repair route for one explicitly selected open, same-repository PR targeting `main`. GitHub Actions numeric dispatch input can arrive as `961.0`; the workflow validates and canonicalizes the number once before GitHub CLI operations, then passes the validated output to the rebase and report steps. A mocked-CLI regression test checks valid integers and rejects fractional/unsafe values. The workflow stays manual-only and is not a substitute for exact-head CI, review-thread resolution, staging evidence or a separate merge decision. The original parsing failure is recorded in [run 42915388112](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/42915388112).

The PR Commander (`.github/workflows/pr-commander.yml`, live and armed since 2026-11-11) adds an unattended repair tier on top of the same merge bar: deterministic lint repair first, then an AI repair worker that invokes the already-installed ChatGPT Codex app once per head on a REPAIRABLE same-repo PR the deterministic tier could not fix (`@codex address that feedback`, with scope limits and prohibitions in the comment; one invocation counts as one of the 3 per-head repair attempts and is recorded as `ai-repair:<sha>:<n>` in the verdict comment). Copilot is unavailable (0 seats, quota exhausted) and the Claude app has no repo wiring, so Codex is the only AI repair path wired. Codex's repair push in this repo is UNCONFIRMED until the end-to-end validation observes it — until then the deterministic tier is the ceiling for verified repairs. The worker never approves, merges, dismisses a review, or resolves a thread; the merge bar still decides every merge. See [PR Commander](PR_COMMANDER.md) and [PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

Production repair should use the health split first:

- `/health` failing → investigate process/deployment/routing/platform availability;
- `/health` succeeding and `/ready` failing → investigate database connectivity/configuration/availability;
- both succeeding while a workflow fails → investigate auth, tenancy/RLS, route/domain behavior, or frontend/backend integration.

### CI acceleration operating mode

CI speed comes from parallel execution and earlier evidence, never from skipping required coverage. `Verify repository` keeps the established required App, App integration, and Web check names while independent child jobs execute typecheck/lint, unit tests, Athena checks, build/audit, and database verification concurrently. Sprint-governance, migration-safety, branch-currency, merge-readiness, live-doc reconciliation, browser evidence, nightly full regression, and workflow-health reporting are supplemental automation unless the live ruleset is separately changed to require a specific check.

The S036 disposable index-evidence workflow is a supplemental, pull-request-scoped PostgreSQL evidence lane. It uses a disposable PostgreSQL service and an isolated synthetic schema, applies the tracked S036 migration unmodified, captures redacted before/after JSON plans, records index size and controlled write observations, rehearses rollback, and uploads the artifact for review. It never uses production credentials or data and does not authorize production application; PR #476 records repository completion, while production application remains separately gated.

The authenticated S027 browser workflow remains operator-triggered and uses the Beta smoke credentials to create fresh runtime authentication state outside the checkout; no serialized Playwright storage-state secret is required. S047 is complete through PR #397 and its completion evidence. The RC workflow no longer depends on baked owner/admin or technician cookie jars: it exercises the owner authentication lifecycle with the maintained Beta smoke credentials, creates fresh owner/admin state through the real login form using those credentials, validates the named organization, and fresh-authenticates the organization-matched technician with its isolated field password for the Field leg. Runtime state stays outside the checkout and is removed before artifact publication. The workflow binds mutating golden runs to the approved `tradeos-costbook-*.vercel.app` and `tradeos-costbook-web-*.vercel.app` Preview host patterns, excludes `-git-main-` previews and Production aliases, runs the S047 golden and resource-backed business-flow checks, publishes failure diagnostics, and fail-closes mutation or screenshot publication outside the documented sanitized non-production boundary. See [CI_ACCELERATION.md](CI_ACCELERATION.md) for the workflow inventory and evidence boundaries.

The authenticated S059 browser workflow certifies the ADR-010 magic-link customer portal the same way: operator-triggered, staff issuance (UI preferred, authenticated API fallback), single-use redemption, portal reads, contract signing, and the negative security matrix at 1440/1024/768/390, with fixtures created at run time in the sanitized TEST Org and every issued token revoked in cleanup. Deployment identity is proven through the Vercel API plus the API deployment's `/health` SHA and `/ready` data-plane project ref — it deliberately does not reuse S027's Vercel env-inventory assertion, which fails on current Preview/staging env metadata. Expired-token and expired-session browser states (B6/E4) are attempted only with the opt-in `attempt_expired_fixtures` input: the script provisions already-expired fixture rows in-process against the verified staging database (protected `staging` environment secret), presents them, and deletes the rows in cleanup, with raw values never transiting inputs or artifacts; otherwise they stay BLOCKED with live-PostgreSQL expiry evidence in `app/tests/s059.portal.integration.ts` as substitute. The A4 wrong-role probe uses the synthetic technician identity with its role verified before any mutation. Staging `7c428acd` lacks main's #1001 session-hash scoping and #937 proposal redaction, so a browser run against staging certifies the staging portal surface, not main's; see [S059 certification evidence](architecture/S059_CERTIFICATION_EVIDENCE.md). This tooling does not change product behavior or complete S059 until a full exact-SHA non-production run passes with retained artifacts.

The authenticated S068 browser workflow certifies the change-order customer workflow the same way: operator-triggered, staff draft creation, priced line items, approve and reject with attributable activity records, and the negative matrix (re-approve, re-reject, draft edit after decision, wrong-role, cross-tenant, unauthenticated, unknown ids, absent portal endpoint) at 1440/1024/768/390, with fixtures created at run time in the sanitized TEST Org and nothing deleted. Deployment identity is proven through the Vercel API plus the API deployment's `/health` SHA and `/ready` data-plane project ref. The wrong-role and cross-tenant probes are BLOCKED until their fixtures are provisioned (owner: Billy); the substitute is live-PostgreSQL decision/audit evidence in `app/tests/s068.change-orders.integration.ts`. Customer portal approve/reject is BLOCKED by design (ADR-010) and is not attempted. See [S068 certification evidence](architecture/S068_CERTIFICATION_EVIDENCE.md). This tooling does not change product behavior or complete S068 until a full exact-SHA non-production run passes with retained artifacts.

RC smoke run #11 identified a staging deployment configuration failure before credential evaluation: the stable backend returned `SUPABASE_URL is not configured`. The guarded `Repair staging Supabase auth configuration` workflow owns that exact recovery by restoring the public TradeOS Staging URL only to Preview scope for the `staging` branch, redeploying the stable backend, and checking `/ready`. It does not copy Production configuration or change application auth policy.

The first repair dispatch stopped before redeployment because Vercel CLI 59.11.2 required explicit confirmation for `env update` and no longer accepted `--yes` for `redeploy`. A later dispatch restored the branch-scoped staging Supabase URL but exposed a stale pinned deployment URL. The workflow uses `env update --value ... --yes` with pinned Vercel CLI 59.11.2. Its repair helper resolves structured deployment data for the captured staging branch SHA, verifies project/team/repository and Preview identity, redeploys by ID, and checks the replacement immutable URL for runtime SHA, database/schema readiness, and invalid Supabase token rejection after issuer initialization. It retains deployment identity on failure instead of certifying a moving alias. Regression coverage rejects stale commits, foreign targets, redirects, and failed readiness. A fresh repair dispatch and authenticated evidence remain required; this repository change does not establish current-main release certification.

The `Beta Evidence` workflow is the release-candidate evidence lane. It is operator-dispatched in `preflight` or `full` mode, generates authenticated storage state at runtime instead of consuming a pre-baked storage-state secret, drives the canonical customer → project → estimate → pricing → finalize → proposal → contract → invoice workflow at 1440/1024/768/390, proves tenant isolation with negative API probes, and validates every retained screenshot against its declared viewport width before publishing artifacts. Canonical and S052 full runs require a foreign Customer or Project fixture. S053 additionally requires a foreign Estimate id; that id independently runs the authenticated Estimate-detail GET denial check (403/404), while its nested browser route is supplemental and requires a project id. S053 also denies foreign Athena draft/apply requests. S056 additionally requires a dedicated synthetic technician identity and a foreign Job id, and denies foreign job read/schedule/assignment requests. S057 reuses those fixtures and additionally denies foreign job field-action/note requests while certifying the technician's mobile field day at 390/768. S066 reuses the S056 fixtures and certifies the technician Project Job row → Field workspace path at 390/768 with refresh, repeated-parameter, and unassigned/foreign/archived negatives. S067 reuses the S056 dispatch chain and certifies conflict refusal plus linked/Project-only Site Visit continuity at all four widths. S064 requires a foreign Estimate id and certifies the builder assembly picker (search, preview, quantity, explicit add, provenance, totals, reload) plus setup-required starter guidance at all four widths. S065 reuses the S056 technician fixture plus a foreign Project id and certifies project takeoff creation with server-recomputed quantities, revision immutability, draft-apply refusal, reviewed Estimate Engine apply with sourceKey provenance, reload at all four widths, and technician/portal/foreign denial. S076 certifies SLO/error-budget instrumentation on staging only: exact `/ready` `slo` registry/dependency/threshold contract, leakage-negative summary shape, authenticated per-journey probes, and unauthenticated 401 probes against the synthetic TEST Org, with signal emission and threshold evaluation recorded exact as not HTTP-observable (semantics proven by `app/tests/slo.test.ts` at the same SHA). S054 additionally requires a foreign Proposal id and certifies estimate finalization, cent-exact proposal transfer, portal review/accept/decline, terminal-action fail-closed, audit attribution, and contractor refresh, with no downstream contract/invoice. It refuses production hosts, the Production alias, `-git-main-` previews, and mutating runs without proof of a non-production data plane. Beta evidence is UNVERIFIED until a `full` run passes; the harness source and CI do not substitute for retained authenticated artifacts. See [testing/BETA_EVIDENCE.md](testing/BETA_EVIDENCE.md).

## RC beta Vercel repair

The manual `Repair RC beta Vercel wiring` workflow is the guarded operational path for repairing the current RC beta's Preview wiring. It requires the explicit `CLEANUP_RC` confirmation, updates only branch-scoped Preview `BACKEND_API_URL`, `EMAIL_FROM`, and `APP_BASE_URL` values for the approved frontend/backend pair, and redeploys only those Preview deployments. It never touches Production or rotates `RESEND_API_KEY`; a successful workflow run is not evidence of email delivery, so the authenticated reset-email smoke remains a required follow-up.

## Required verification

The October 2026 CI action-refresh lane updates `actions/setup-node` from 7.0.0 to 7.1.0 across the existing GitHub Actions workflows without changing workflow triggers, permissions, target Node workload versions, or the set of protected required checks. SHA-pinned uses advance to `949feb2413d6458794dcd2491c4babbbce0c15c1`; existing version-tagged uses advance to `v7.1.0`. PR #1341 refreshes `actions/setup-node` from 7.1.0 to 7.2.0 across 34 workflow files on 2026-12-07; SHA-pinned uses advance to `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` and version-tagged uses advance to `v7.2.0`, with no change to workflow triggers, permissions, target Node workload versions, or the set of protected required checks. The workflow-security policy and Actions lint checks remain expected supplemental evidence. Documentation ownership checks still require this Command Center, the docs entrypoint, and Repository Governance for behavior-changing workflow edits; version-only Dependabot bumps are exempt (Dec 7, 2026 founder decision, option (a); see `docs/REPOSITORY_GOVERNANCE.md`).

Expected required CI jobs include:

- `Docs consistency` — validates PR-description structure first, then PR-preflight tests, autonomy-reconciliation regressions, and documentation ownership validation;
- `App lint, unit tests, and build` — Prisma schema validation, high-severity production dependency audit, TypeScript typecheck, backend unit tests, Athena contracts/smoke/perf, build, the `Costbook provenance audit` child job (`npm run costbook:audit-provenance`, blocking only on structural corpus defects, never on missing-provenance warnings, added 2026-09-10), and tracked-source cleanliness when the pull request changes `app/**` or `packages/knowledge-engine/**`; the required job still reports success without expensive setup for unrelated pull-request diffs;
- `App integration tests` — actual production migration-path rehearsal against disposable PostgreSQL plus live integration/RLS verification for every pull request, merge group and main push; this required job is never skipped based on changed paths;
- `Web lint and build` — production dependency audit, frontend unit tests, lint, build, and tracked-source cleanliness when the pull request changes `web/**`; the required job still reports success without expensive setup for unrelated pull-request diffs.

Pushes to `main` run all app, integration, and web verification lanes. App/Web child-lane path scoping reduces unrelated CI work; the required integration suite always executes, and required check names and branch protection remain unchanged. The required App and Web summary jobs aggregate parallel child jobs so the branch-protection interface remains stable while wall-clock verification is reduced.

Repository workflows use supported action-runtime majors (`actions/checkout@v7` and `actions/setup-node@v7`) independently of the explicit Node versions exercised by the jobs. The 2026-08-18 checkout patch refresh to v7.0.1 is CI-runtime maintenance only; application runtime versions are unchanged. The dedicated dependency-review gate now uses `actions/dependency-review-action@v5`; that action's internal runtime is Node 24 and does not change the Node versions used to build or test TradeOS. PR #1056 refreshes the gate from v5.0.0 to v5.0.1 (SHA-pinned to `bbc44d14a204704ccc493733616cd1e93a0321ec`); the `fail-on-severity: high` threshold and read-only contents access are unchanged, and no workflow permission, secret, trigger, explicit Node workload version, auth/RLS, schema, or TradeOS product-runtime behavior changes.

Secret rotation for allowlisted machine secrets (`EMAIL_OUTBOX_SEALING_KEY`, `CRON_SECRET`, `ABC_CATALOG_READ_DATABASE_URL` — the Layerbase reader credential, stored as the `abc-sandbox` environment secret after an in-job `ALTER ROLE` + pooler sync + `psql` verify-full proof — `PRODUCTION_STORAGE_VERIFY_DATABASE_URL`, the #1477 read-only storage-verification reader stored as a repo secret after a staging rehearsal and Billy's production-environment approval, and `KNOWLEDGE_IMPORTER_DATABASE_URL`, the AIE-011 document importer credential (Billy, 2026-12-23) stored as each environment's secret after joint runtime+importer provisioning, privilege audit, and pooler proof; `.github/workflows/knowledge-import.yml (runtime visibility probed by connecting as tradeos_app; admin SET ROLE is denied)` then publishes committed reviewer-approved manifests from `knowledge-manifests/` (DOE Building America first, staging acceptance before production, production publishes behind Billy's environment approval) Batch mode (`mode=batch-all`, Billy 2026-12-24) publishes all 38 approved manifests in order in one job under one production approval, digests pinned, preflight first, fail-stop; membership is the explicit `knowledge-manifests/batch-registry.json` allowlist (no auto-discovery; a future registry/labor batch joins only by deliberate registration, unregistered manifest directories fail-stop), preview with `node scripts/knowledge-import-batch-list.mjs --dry-run`. runs through `.github/workflows/secret-rotation.yml` (Billy, 2026-12-20): the value is generated inside the job, masked immediately, placed via the Vercel/GitHub APIs, and verified names-only, so no agent or human ever sees it. Dispatch is `main`-only with a `ROTATE_<name>` confirmation; Billy places `VERCELTOKEN` and `GITHUBPAT_TOKEN` repo secrets once (plus, for the Layerbase target, the `LAYERBASETOKENS` abc-sandbox environment secret Billy placed 2026-12-20). Staging `CRON_SECRET` syncs via target `vercel-preview-staging+github-staging-env` (Vercel Preview/`staging` + GitHub `staging` environment secret, preflight dummy write/delete, never the repo secret) so `.github/workflows/athena-staging-test-alert.yml` can dispatch one marked `?test=true` delivery-proof email to the staging recipient; test mode refuses production in the route and writes no `athena_alerts` row. Procedures and guardrails: `docs/SECRET_ROTATION_RUNBOOK.md`. Human passwords remain Billy's hard gate. Vercel upsert confirmation is the re-listed entry's `updatedAt` advancing (response shape varies; run 50686660075).

The optional Dependabot patch auto-merge workflow is deliberately narrower than required CI: it can only enable GitHub auto-merge for same-repository Dependabot PRs targeting `main` whose metadata is `version-update:semver-patch`. Minor/major updates remain manual, and required checks, branch freshness, review threads, and branch protection still determine whether a patch PR actually lands. Its metadata step is pinned to the immutable `dependabot/fetch-metadata` v3.1.0 commit and runs from the normal `pull_request` event rather than `pull_request_target`; the action's Node 24 runtime is limited to GitHub Actions and does not change TradeOS workload runtimes.

The optional `preview-smoke-check.yml` workflow is not part of required CI either: it runs `web/scripts/preview-smoke-check.mjs` against a live Preview deployment (frontend reachability, backend `/health`/`/ready`, and a hard fail if either target points at Production) via manual `workflow_dispatch` or a best-effort `deployment_status` trigger — see `docs/REPOSITORY_GOVERNANCE.md` for its known auto-trigger limitation.

Documentation foundation/governance work should run:

```bash
npm run pr:preflight -- --base origin/main
npm run pr:test
npm run prisma:pin-check
npm run docs:test
npm run docs:check -- --base origin/main
git diff --check
```

The exact required-check and ruleset configuration remains live GitHub state and must be verified before changing repository controls.

Exemption semantics (fixed 2026-11-23): `docs:check` suppresses an ownership rule only when every changed file triggering the rule is covered by an `exemptions:` path; a rule still fires if any triggering file is not exempt. Suppressed rules are listed in the check report. A `versionOnlyExemptions:` entry suppresses a rule for a covered file only when that file's diff changes nothing but `uses:` version pins (same action, version differs); detection keys on diff content, not on the PR author, and version-only files are listed in the report. Version-only Dependabot bumps to `.github/workflows/**` are exempt from the owning-doc requirement (Dec 7, 2026 founder decision, option (a)); any behavior-changing workflow edit still requires the owning docs.

## Current risks and guarded areas

- Production migration changes remain manual/approval-gated; pull-request CI may rehearse tracked migrations only against disposable databases.
- The former `packages/knowledge-engine/knowledge-engine/**` self-nested duplicate was removed in the founder-approved cleanup on 2026-08-24 after full hash, reference, and loader/path-resolution evidence. The canonical top-level package remains authoritative.
- Settings/Brand Studio asset persistence must keep service-role access server-only and organization-scoped.
- S027 implementation must extend existing Costbook, supplier, Knowledge Runtime, AI Estimate Assist, and Estimate Engine seams; do not create mock production data or autonomous AI write paths.
- PR #257 does not alter Costbook architecture or permissions. Its supplier proposal claim is transactional and review-first: only a successfully claimed pending row may mutate Material/audit state.
- CODEOWNERS currently provides routing/visibility. ADR-009 records the founder-authorized solo-maintainer merge exception: live rules must keep required checks and review-thread resolution while removing the implicit extra-approval deadlock; code-owner approval should be raised only when another qualified maintainer joins. Since 2026-11-21 the ADR-009 record cites the founder's blanket authorization (per-item founder-word gates for merges, review dismissals, staging-apply gate clicks, and production touches removed) instead of a per-item word.
- `.coderabbit.yaml` was deleted 2026-09-15, removing its per-path automated review guidance for auth/tenant-isolation/RLS, Athena boundaries, behavioral coverage, and server/client boundary checks.
- The CodeRabbit GitHub App's repository access was not revoked by that deletion, so default app review behavior may continue independently of repository configuration until access is explicitly reconciled.
- **Sensitive-change review gap:** CODEOWNERS routes these paths but does not itself require an approving review. Until equivalent path-specific review is restored, a green PR can still lack explicit review of JWT/membership/forced-RLS tenant boundaries, migration and data-integrity effects, API/server-client compatibility, or the regression tests that demonstrate those contracts. For each affected PR, record the relevant contract and test evidence in its risk review and verify the final head before merge.
- **Unsettled app behavior and access:** If the installed CodeRabbit app continues default reviews, quota-limited or stale `CHANGES_REQUESTED` reviews may again block a repaired PR, while an absent app review must not be counted as coverage. An organization administrator needs to verify its current repository access and granted permissions, then decide whether to retain, scope, or remove it; update this record and the review workflow after that decision.

## Session execution

The sole executable general session contract is `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`. Use its Canonical Startup Flow before editing and Canonical Completion Flow before handoff. The Command Center reports current operating context and does not define a competing checklist.

## Next engineer starts here

S007 is complete through PR #261, S008 through PR #264, S009 through PR #267, and S010 through PR #276. S011 is `DONE` through PR #283 and completion evidence #284. S012 is `DONE` through readiness #285, implementation #286, and completion evidence #288. S014 is `DONE` through founder-decision PR #301 and ADR-006. S015 implementation PR #310 and completion-evidence PR #312 are merged. S016 implementation PR #314 merged as `e1618db5926134d4cc6ec9b4c05fd754f4b2ca2b`; its separate completion-evidence lane records the exact-head checks, review disposition, and residual production/browser evidence limitation. S017 implementation PR #317 and corrective PR #319 are merged; its separate completion evidence is recorded. S018 implementation PR #290 and completion evidence #292 are merged. S019 implementation PR #296 and separate completion evidence #297 are merged. S020 implementation PR #322 and completion evidence #323 are merged. S021 implementation PR #299 and completion-evidence PR #300 are merged. S024 is `DONE` through founder-decision PR #301 and ADR-008. S022 readiness PR #324, implementation PR #325, focused coverage PR #328, and completion evidence PR #329 are merged. S025 implementation PR #331 merged on 2026-08-25 as cffc92697196fea22b144424fd9fec4d8865aa44, with completion evidence recorded in docs/architecture/S025_COMPLETION_EVIDENCE.md. S026, S027, S028, S030, S040, S041, S042, and S047 are DONE with merged evidence. S040 implementation PR #346 merged as `6fb0596c6a865923627e621c0933033dad3c636b`; completion evidence is recorded in `docs/architecture/S040_COMPLETION_EVIDENCE.md`. S041 implementation PR #351 merged with completion evidence in `docs/architecture/S041_COMPLETION_EVIDENCE.md`; S042 readiness #353 and implementation #354 are merged, with completion evidence in `docs/architecture/S042_COMPLETION_EVIDENCE.md`. S043 implementation PR #395 merged as `ca042c3a282b03d26f5f5fa389b7b49b9aa02e85`, with completion evidence in `docs/architecture/S043_COMPLETION_EVIDENCE.md`; S047 implementation PR #397 merged as `49f6e729b4b23b26b2b43ebd784107fc8bc19661`, with completion evidence in `docs/architecture/S047_COMPLETION_EVIDENCE.md`. S036 is now DONE after PR #476 merged; S044/S045 remain blocked on production access.

## Source-of-truth links

- [TRADEOS_BIBLE.md](TRADEOS_BIBLE.md)
- [CURRENT_STATE.md](CURRENT_STATE.md)
- [PRODUCT_SCOPE.md](PRODUCT_SCOPE.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [DOMAIN_MODEL.md](DOMAIN_MODEL.md)
- [API_REFERENCE.md](API_REFERENCE.md)
- [RBAC_MATRIX.md](RBAC_MATRIX.md)
- [WORKFLOW_LIFECYCLES.md](WORKFLOW_LIFECYCLES.md)
- [ROADMAP.md](ROADMAP.md)
- [SPRINT_BACKLOG.md](SPRINT_BACKLOG.md)
- [REPOSITORY_GOVERNANCE.md](REPOSITORY_GOVERNANCE.md)
- [SESSION_HANDOFF.md](SESSION_HANDOFF.md)
- [DOC_OWNERSHIP.yml](DOC_OWNERSHIP.yml)
- [CI_ACCELERATION.md](CI_ACCELERATION.md)
- [TradeOS Product Design Contract](../.stitch/DESIGN.md) — canonical written UI/design contract paired with the canonical Figma master; capability/current-state docs still govern shipped behavior
- [modules/](modules/)
- [decisions/](decisions/)
- [agent-prompts/](agent-prompts/)

## S026 completion

S026 implementation PR #334 merged on 2026-08-25 as b53510eff86899261134f957377e1ba65b60dbe2. The bounded Estimate Engine change serializes persisted line-item sort-order allocation on the parent Estimate row while preserving existing RLS, draft-only, pricing, idempotency, and API boundaries. S027 is now DONE after authenticated rendered Costbook browser evidence run `#22`; S036 is DONE after PR #476. S051 is `DONE` through merged PR #538. S053 remains `IN_REVIEW`, while S064 is active `IN_REVIEW` in PR #624 under the evidence-decoupling rule.

## S028 completion

S028 implementation PR #338 merged on 2026-08-25 as dcc72796c1bfd945de1f8303062103c8e8c4690c; completion evidence is recorded in docs/architecture/S028_COMPLETION_EVIDENCE.md. S030 implementation PR #341 merged as `d8e07606737de561b7cbed4e0be72ce875fae73c`; completion evidence is recorded in `docs/architecture/S030_COMPLETION_EVIDENCE.md`. S040 readiness PR #345 and implementation PR #346 are merged; completion evidence is recorded in `docs/architecture/S040_COMPLETION_EVIDENCE.md`.

## S030 readiness

S030 implementation PR #341 merged as `d8e07606737de561b7cbed4e0be72ce875fae73c`; the Dispatcher Workspace completion evidence records the shipped assignment, scheduling, conflict, lifecycle, responsive, organization/RLS, and declined-assignment reactivation behavior. Authenticated browser evidence remains environment-dependent. S027 is independently complete after run `#22`.


## Automated maintenance lanes

TradeOS includes two governed maintenance workflows: CodeQL remediation runs on a schedule or manual dispatch and opens isolated PRs for bounded alerts; the frontend code-quality lane runs ESLint autofix on a schedule or manual dispatch and opens a PR only after tests, lint, build, and diff validation pass. Neither lane writes directly to `main`, bypasses branch protection, or makes product, schema, authentication, authorization, billing, or production-trust decisions.

### PR Commander — autonomous PR coordination (live, armed) — 2026-11-10

When a PR requires two-tenant staging evidence, apply `needs-staging-proof` before it becomes eligible for merge. [Record the passing run on the exact head](REPOSITORY_GOVERNANCE.md#pr-commander-staging-proof-and-holds) before handing it back to the queue. Keep `do-not-merge` in place while a founder hold is active.

The [PR Commander](PR_COMMANDER.md) (`.github/workflows/pr-commander.yml`,
merged as PR #964, squash `0526b61f`, main) adds a third, queue-wide
automation lane: an hourly sweep at :17 UTC plus a read-only fast path on
every `pull_request` event, evaluating every open PR against the Commander's
merge bar — unchanged for the workflow, which still requires no standing
change request because it has no review-dismissal path (the agent merge bar
in AGENTS.md no longer includes that element, per the 2026-11-21 blanket
authorization) — and enabling native auto-merge only when every gate passes
at one exact head SHA. It composes the existing verify / merge-readiness /
pr-maintenance / CodeQL-autofix pieces and rebuilds none of them. **Status:
live and armed.** Write action requires the repository variable
`TRADEOS_PR_COMMANDER_WRITE_ENABLED` set to exactly `"true"` **and** a manual
dispatch with `mode=armed` (for dispatch runs) or both variables exactly
`"true"` (`TRADEOS_PR_COMMANDER_WRITE_ENABLED` and
`TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED`, for schedule runs); `pull_request`
runs can never act, and schedule runs are read-only unless both variables are
set. The ADR-009 gate detects the record from the PR body (snapshot carries
`body`; fixed 2026-11-23 after the snapshot never set the record flag and
every migration PR mis-evaluated as BLOCKED). Exact `"true"` is enforced by a case-sensitive shell check at the top of the "Apply verdicts" step, before any write — the job `if:` compares strings case-insensitively and cannot enforce it alone. The variable is set and the founder-installed
repair-push secret `TRADEOS_PR_COMMANDER_PUSH_TOKEN` is in place. First
post-merge dry-run (run 42930226341) and first armed run (42930606887) both
verified from main on PR #953: dry-run verdict BLOCKED fail-closed on a
transient unknown merge state with zero writes; armed verdict REPAIRABLE
(behind branch) with a verdict comment posted and nothing merged. **Policy
exception (founder, 2026-11-10):** the armed `act` job holds
`actions: write`, scoped to dispatching `pr-maintenance.yml` for REPAIRABLE
behind-branch verdicts — the first armed run proved the dispatch was not
wired in v1 (a behind PR got a verdict comment only) — and, since the
2026-11-23 widening (founder decision #18-A), to dispatching
`codeql-autofix.yml` on demand (at most once per Commander run, one
repair attempt per head, REPAIRABLE PRs with a security reason only).
The exception is
recorded in the `Workflow security` policy script (`POLICY_EXCEPTIONS`) and
in [Repository governance](REPOSITORY_GOVERNANCE.md); end-to-end rebase
dispatch depends on PR #965's numeric-input fix in `pr-maintenance.yml`.
Founder-only boundaries changed 2026-11-21: review dismissals, staging-apply gate clicks, and production touches are no longer founder-only (blanket authorization) — agents may do them under the conditions in AGENTS.md and Repository governance — while secret creation/rotation, closing PRs as superseded, pushing to main, bypassing protections, posting GitHub reviews, undrafting unready drafts, and do-not-merge holds remain founder-gated. Update 2026-12-17: the founder adopted exactly three carve-outs (Repository governance delegations (f)–(h)) — provably-contained superseded-PR closure with cited evidence, "Demo — "-prefixed demo-record deletion with a logged list, and undraft-for-CI with a do-not-merge hold attached first; all other boundaries above are unchanged. Update 2026-12-20: two further hard gates removed (Repository governance delegations (g) and (i)) — CodeQL alert dismissal delegated when a false positive is proven with recorded evidence (real findings still block/escalate), and production deletion expanded from "Demo — "-prefixed records to clearly synthetic test records (`example.com`, 812-555-01xx, "Delete Me" fixtures) with the deletion list logged every time; real customer records and money commitments (capped infra spend not approved) remain gated. The Commander workflow itself is unchanged: it never dismisses a blocking review, never auto-resolves threads in v1, never undrafts a PR, never applies migrations or staging-apply gates, never touches production, and never changes a ruleset, so it still escalates those actions for an agent to handle. Copilot Agent Merge is not available as a delegation path (0 org seats, quota failures, disabled review ruleset — verified 2026-11-10); delegation is deterministic repair, CodeQL Autofix, and CodeRabbit re-review. Setup and disable steps are in [PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

### GitHub Actions runtime maintenance

The CodeQL autofix lane now pins `actions/github-script` v9.0.0 by immutable commit SHA. The embedded script uses only the injected `github`, `context`, and `core` objects, does not call CommonJS `require('@actions/github')`, and does not redeclare the v9-injected `getOctokit` parameter. This is GitHub Actions runtime maintenance only; workflow permissions, triggers, TradeOS workload runtimes, auth/RLS, schema, billing, and product behavior are unchanged.


## S053 certification update — 2026-10-02

The structured scope-to-estimate implementation is already on `main`; S053 is `IN_REVIEW` because authenticated browser certification is still required. That unresolved certification remains a release gate but no longer blocks independent Phase 12 implementation, so S064 can continue independently and is now `IN_REVIEW` in PR #624. The active evidence lane is `test/s053-browser-certification`: it adds an opt-in `s053` mode to the existing Beta Evidence workflow so a full non-production run can prove no silent write before Apply, visible confidence/provenance, explicit reviewed apply through Estimate Engine, pricing refresh, persistence after reload, and the required viewport behavior. This tooling does not mark S053 complete until a passing full run is retained.


## S062 Universal Create reconciliation — 2026-10-02

PR #615 already landed the shared Universal Create route contract and most context-aware entry routing. PR #629 merged the two bounded remaining gaps and S062 remains `IN_REVIEW` pending browser/permission/refresh evidence: a newly created Customer opens its Customer record, and context-free Create → Job preserves `intent=job` through Project creation and continues into that Project's Job workflow. Do not duplicate PR #615 or broaden this sprint into unrelated navigation work.


## S061 Today implementation reconciliation — 2026-10-02

Current `main` already contains S061's structural implementation through merged PR #585 (`7abfabcdc38d09d4dbed08286835c95b6c6a1b52`). Do not create another Today redesign branch. The only outstanding S061 gate is its listed S060 release-certification prerequisite; a repair branch is warranted only if that evidence reproduces a concrete current-main defect.

## S052 certification harness merged — 2026-10-03

Readiness PR #636 merged as `ee714a38c52ef59ab97d1218d70bdab2af2ad35f`; certification PR #637 merged as `16d297f70e8bd0d2e89b3506e06cd04cbfbd3a60`. The `s052` Beta Evidence harness is now on `main` and preserves the existing Customer/ServiceAddress/Project, auth, membership, and tenant-isolation contracts. Exact-head required CI, branch currency, workflow security/governance, dependency review, live-document reconciliation, and review-thread resolution passed before merge. S052 remains `IN_REVIEW` because one retained full non-production evidence run is still required. The merge-SHA production deployment was canceled and staging remains on an older SHA, so no matching approved non-production frontend is currently available; dedicated synthetic role/foreign-tenant fixture availability is also unverified through the available secret-safe integrations. Treat this as a certification-environment blocker, not a reason to reopen product implementation.

Dec 8, 2026 update: the inactive-member lockout surfaced by the S052 fixture check was a fixture-data defect, not app code — the inactive member held no S052 membership and an active TEST Org membership. It was corrected via the service-role API and verified live in the UI (inactive member gets 403 on `GET /api/v1/settings`, S052 admin + foreign admin still 200; UI shows "User exists but has no active organization membership"). Regression test PR #1350 merged Dec 8 as `de1e2a07`; follow-up risks are recorded in PR #1351 (`394c28cb`). S052 stays `IN_REVIEW` until one retained full non-production `s052` evidence run passes.


## S066 mobile field implementation — 2026-10-03

Readiness PR #633 merged as `2022b1c0f266f1a7afff5b2d38121b6ee49f3`; implementation PR #634 merged as `50fe143a31e245718cb97d31f4595883a156d84a`. S066 remains `IN_REVIEW` because retained authenticated responsive, assignment/tenant-negative, failure, and refresh evidence is still outstanding. The merged bounded slice links technician-visible Project Job rows into `/field?job=<id>`, preserves explicit assigned-Job selection, uses neutral labels when today's list cannot establish membership, rejects archived Jobs as actionable field work, and safely normalizes repeated `job` query parameters while preserving the existing assignment-scoped `getFieldJob` authorization boundary. No backend route, lifecycle, schema, permission, RLS, financial handoff, offline mode, or unsupported field mutation was added. Exact-head Web/docs/governance verification passed before merge; S057 remains a separate release-certification prerequisite.

## S067 scheduling calendar and visit continuity — 2026-10-04

Readiness PR #642 merged as `3333414e6c5d7939b0a7446c261cc619ae2bbb3c`; S067 is now `IN_REVIEW` in draft PR #644. The existing Job schedule/reschedule/conflict/assignment engine remains authoritative. The first bounded implementation slice connects scheduled Job context from Dispatch/Project into the existing Site Visit intake, validates that context against loaded unarchived Project Jobs, persists the existing optional `SiteVisit.jobId`, preserves Project-only intake, and revalidates Project/Today/Dispatch/Field after save. Owner/admin/dispatcher write controls retain the existing CRM write-role boundary. No backend scheduling rule, schema, lifecycle, auth/RBAC/RLS, external-calendar, GPS/route, notification, or second scheduling model is added. Hosted verification/review plus retained responsive, permission/tenant-negative, and refresh evidence remain open; S056 remains a separate release-certification prerequisite.

## Sprint governance base-scope repair — 2026-10-04

The sprint-governance workflow applies READY/PLANNED transition-diff policing and DONE-evidence transition validation only to pull requests targeting `main`, where the numbered backlog is authoritative. Non-main synchronization PRs still run sprint-state validation, docs tests, PR preflight, and docs-ownership checks, but they no longer reinterpret historical main transitions against a stale branch base. This repairs the deterministic false positive reproduced by the staging synchronization lane without weakening main-branch sprint governance.



### Playwright agent Chromium evidence

A manual GitHub Actions lane provides hosted Chromium execution for the root
Playwright agent suite. The lane is restricted to approved sanitized
Preview/Staging targets, uses read-only repository permissions, and uploads the
HTML report plus browser artifacts. Its authenticated mode creates fresh
Beta-smoke storage state outside the checkout, verifies the expected
organization, then exercises **Today**, **Customers**, **Projects**,
**Estimates**, **Proposals**, **Contracts**, and **Invoices** without mutating
business or financial records. Optional inputs (`estimate_stage_path`,
`spec_file`, `use_test_org`) let a dispatch run a single estimate spec against
a seeded draft route as the TEST Org staging test account
(`TEST_STAGING_EMAIL`/`TEST_STAGING_PASSWORD`) instead of the Beta smoke
identity. Existing sanitized records are used to prove the
corresponding detail surfaces; missing records must render truthful empty
states. Authenticated traces are disabled, agent MCP startup remains
origin-constrained, and session state is removed before artifacts are uploaded.
This broadens browser diagnostics but still does not establish exact-head
release certification or payment/contract correctness; Beta Evidence remains
authoritative for that proof.

## Costbook 47802 supplier evidence seed lane

**Activation checkpoint (2026-10-08):** PR #694's classification migration successfully deployed through the existing protected production Prisma migration workflow; both nullable code columns are present on `materials` and `supplier_products`. Production currently holds six suppliers but only 510 supplier products and 510 observations, all from ABC Supply's source file, so the 3,188-row corpus has not been fully seeded. The next operator lane is the manual 47802 seed workflow: first merge the reviewed restricted-role connection fallback (#697), preserving the `.<project-ref>` Supavisor session-pooler username suffix, then explicitly dispatch with the intended tenant owner/admin and verify all six suppliers, 3,188 products and 3,188 observations. No Cron activation or Material unit-price auto-update is implied.

Founder-authorized operational work adds a bounded import path for the 3,188 verified Terre Haute supplier observations merged in PR #682. The implementation reuses the existing Regional Supplier Evidence service and background database session, creates only supplier records represented by the checked-in corpus, imports in bounded batches, and verifies exactly six suppliers plus 3,188 source products/observations. Source workbook canonical keys are deliberately not trusted during seed; existing governed matcher/review boundaries remain authoritative. The production workflow is manual, confirmation-gated, serialized, and scoped to one explicit organization/user context. No `Material.unitCost`, Estimate pricing, schema, RLS, auth, or numbered-sprint state changes are included.


## Assembly Catalog browser-evidence follow-up (issue #518)

PR #709 merged the NAHB/CSI/trade/unit/installation browse facets. The next
bounded validation lane is the manually triggered
`.github/workflows/assembly-catalog-browser-evidence.yml`: exact-SHA
non-production Vercel/Supabase attestation, two real independently logged-in
members of one sanitized tenant (owner/admin and Costbook read-only), desktop
1440px and mobile 390px interaction/screenshot evidence. The login helper
verifies effective Costbook permissions via the non-mutating workspace GET,
not the Settings path. This is test infrastructure, not evidence of a passing
hosted run or authorization for production deployment; an operator must supply
the isolated deployment and two valid role fixtures first.

## ABC Supply Material backfill review (PR #705)

**Current status (PR #705):** The guarded link-only production workflow exists, with bounded per-session pagination, duplicate-SKU and conflicting-link checks, and no promotion of supplier observations into Material costs. No live import or link operation has been authorized. The ABC sandbox pricing result remains unverified; newly created Materials still require the separately reviewed single-product activation path.

## PR #705 bounded linking operator implementation

The protected `.github/workflows/backfill-abc-materials.yml` operator workflow now supports a confirmation-gated, production-environment, restricted-role **link-only** backfill with dry-run enabled by default. The runner processes at most 25 supplier products per tenant-scoped database session, advances by product ID, and links only a unique eligible ABC supplier SKU to an existing active Material with the same supplier, SKU, and purchase unit. It creates no Materials and changes no Material prices; new Materials still require separately reviewed, owner-approved single-product activation. This workflow has not been production-executed or proven by live ABC sandbox pricing.

## Required integration context execution — 2026-10-13

`Verify repository` runs the actual `App integration tests` job for every pull request, merge-group and main push after scope detection. The prior backend-path condition skipped this branch-protection-required context on frontend-only PRs such as #731/#732. The required integration/migration rehearsal now executes regardless of App/Web scope; other non-required backend jobs retain path scoping. No synthetic success context, branch-protection change, credential change or production database access is introduced. Existing psql provisioning and the disposable-database test runner remain unchanged. Hosted execution is required before claiming integration PASS. Rollback is restoring the job condition, which also restores the known skipped-context gap.


**Dispatch startup repair (2026-10-15):** Run #38797027952 failed before checkout because its confirmation step inherited `working-directory: app`; the directory was absent. The confirmation step now explicitly runs in the repository workspace root (`.`), preserving confirmation before checkout and `app` working-directory for subsequent steps. This is a runner-path fix, not ABC provider authorization or live API evidence.

## ABC sandbox Product API live proof — gated follow-up to #736 (2026-10-13)

Issue #735 owns the full catalog requirement. PR #736 merged a sandbox-only, disabled-by-default, read-only provider-backed browse surface. The next independent proof is `app/scripts/probe-abc-sandbox-catalog.ts` plus the manual `abc-sandbox-catalog-evidence.yml` workflow. It reports the actual provider page/totalItems/totalPages contract, or a redacted failure, without persisting catalog data or requesting contractor-specific pricing. Phase 0 extends the same workflow with a `phase0` mode: three 1000-item pages plus one hierarchy page, page latency p50/p95, and a field census — counts and tallies only, still zero stored rows — whose numbers are posted to #735. The first live run (45901367450) failed with the generic `provider_or_schema_failure` after ~43 s, consistent with the 12 s request timeout on 1000-item pages; the fix (120 s per-request timeout, 2 attempts, distinct failure codes) is merged. The second live run (45904451563) ran ~51 s but failed on `catalog_probe_hierarchy_shape_mismatch` — real sandbox hierarchy levels do not all carry `code`/`label` as documented; the follow-up records shape deviations as census findings instead of failing the run, and reads the hierarchy page through the probe-only `listHierarchyRaw` (CodeRabbit on #1129 caught that the strict `listHierarchy()` would abort the run on the same data). The third live run (45910971460, on merged #1129) PASSED validation — the probe completed; the step summary is now also echoed to the job log so the numbers are API-retrievable, since the summary markdown is only readable in the authenticated web UI. Phase 1 (merged #1133) added the governed schema/RLS design, and Phase 2 builds the importer itself (`abcCatalogImport.ts` + `run-abc-catalog-import.ts` + the manual `abc-sandbox-catalog-import.yml` workflow): checkpoint-after-commit resume, content-hash upsert, hierarchy seed, dry-run first, and a ~2 GB headroom gate — importing into a disposable Postgres in the runner, since no single GitHub environment holds both the ABC credentials and a staging database URL (owner action to place one half with the other). Required inputs are explicit operator confirmation and authorized sandbox-only `product.read` client credentials scoped in GitHub Actions. Vercel variables do not automatically propagate to Actions. An unrun workflow or green mock tests are *not* live-provider evidence. Dry runs now log one stderr line per hierarchy and item page (counts only), the workflow tees the CLI's stderr to the live step log, and a CLI exit without a report fails validation with the CLI exit code instead of a bare JSON SyntaxError. The evidence workflow also has a tail probe (`tail_pages`) that re-reads explicit catalog pages in isolation through the importer's read path and reports per-page counts and uniqueness — counts only — to diagnose the final-page shortfall (page 259 returning 491 items against totals 258,494/259) that failed two full imports identically. That shortfall is now accepted as documented provider drift (founder decision 2026-11-30, #735): the importer tolerates a final-page shortfall of up to 3 items, records it as `providerDriftItems` on the run report, and the workflow reconciliation accepts it; anything larger still fails the run. The durable path now has its own reviewed workflow, `abc-layerbase-staging-import.yml`: preflight (TLS verify-full + #1305 bootstrap guard assertions + live headroom gate against the 5 GiB Layerbase cap with the #1267 256 MiB reserve), dry-run asserting stored counts unchanged, bounded write, cross-dispatch resume from the saved checkpoint in a separate job, full import within the documented drift, and a second run that must be 0 adds / 0 updates — all in the `abc-sandbox` environment with `DATABASE_URL` wired from the owner-placed `ABC_CATALOG_WRITE_DATABASE_URL` secret, never the application database. Current state (2026-12-05): the #1305 bootstrap is applied and verified (four catalog tables, forced RLS, 12 policies, all empty) and the writer secret is placed in `abc-sandbox`; two dry runs (47516173614, 47517013046) failed at the TLS preflight with the real `psql` error hidden (both streams went to `/dev/null`), so the preflight now captures and prints the final attempt's `psql` error on failure (PR #1319). Branch dispatches skip by design — every job is gated `github.ref == 'refs/heads/main'` — so diagnostic workflow changes must merge before they can be exercised live (proven by run 47517762340, which completed `skipped` from the diagnostic branch); the next step after merge is a dry run on `main`. That dry run (47523669380) surfaced the real error: with `sslmode=verify-full`, `psql` needs a root CA file and the runner has none at `~/.postgresql/root.crt` — the fix points libpq at the system trusted roots (`sslrootcert=system`), keeping full verification. The next dry run (47525197455) failed one layer deeper: the TLS guard called `ssl_is_used`, which is not a PostgreSQL function — the guard then read the stock `pg_stat_ssl` view for the current backend (`pg_backend_pid()`). That proved wrong behind the pooled writer host: dry run 47532309899 connected under `sslmode=verify-full` yet the view reported the pooler-to-server leg as non-TLS, so the guard now proves TLS client-side with psql `\conninfo` (fail closed when the psql 18 table row `SSL Connection|true` — or the psql <=17 sentence `SSL connection (protocol: ...)` — is absent; dry run 47535641518 failed closed on the sentence-only grep, and the failure branch now prints the conninfo output; dry run 47540474816 then passed the TLS guard but failed at headroom — the headroom and stored-counts steps had no `sslrootcert=system` append, #1320 having covered only the TLS step — and all four psql URL constructions now append it).

Maintain leg (2026-12-24): the durable import has run live — first full import completed 2026-12-14 into the persistent Layerbase staging database (262,865 items, zero drift) — but nothing maintains it: no delta importer, no schedule, every `abc-*.yml` workflow `workflow_dispatch`-only, catalog ~10 days stale. ABC's `sinceLastModifiedDateTime` delta window is 7 days maximum, so the next refresh must be a full reconciliation through `abc-layerbase-staging-import.yml` first; a delta started outside the window would silently miss changes. `.github/workflows/abc-layerbase-delta-sync.yml` is a fail-closed gated draft of the daily leg (enable variable `TRADEOS_ABC_CATALOG_DELTA_SYNC_ENABLED` exactly `true`, exact manual confirmation, refusal without a delta importer or outside the window, not-implemented final step, `abc-sandbox` secret names only, shared concurrency group with the full import). It stores nothing and syncs nothing until the delta importer lands and is proven manually; the runbook section "Staleness and the 7-day delta window" in `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md` carries the last-sync check, tombstone semantics, and never-purge rule. ABC production (#719) remains untouched and skipped.

Do not start any durable ABC Get All Items import or seven-day delta storage beyond the authorized shared-reference-copy use (Penny Simpson, 2026-11-25, recorded on #735) or the Phase 2 importer and its runbook. Keep issue #735 open until full persistence/sync (where permitted), browser evidence, customer-authenticated pricing, Material review, and Estimate handoff are actually verified.

Staging Prisma migration execution is wired through `.github/workflows/deploy-staging-migrations.yml` on branch `ops/staging-prisma-migrations-20261018` (PR pending). It is manual-only, checks the exact TradeOS Staging Supabase host and invoice migration precondition, uses the existing Prisma deployment script, and verifies the resulting ledger. Before dispatch, configure the dedicated `STAGING_DATABASE_ADMIN_URL` and `STAGING_APP_DB_ROLE_PASSWORD` secrets in GitHub Environment `staging`. No database migration has been run by this workflow setup.


## Protected staging Preview binding attestation

The manual, reviewer-gated `.github/workflows/attest-staging-preview.yml` workflow provides read-only effective Preview configuration checks when this connector cannot list Vercel environment metadata (403). Dispatch from `main` only, after workflow review. It accesses the existing GitHub `staging` Environment, pins both Vercel project IDs and the `staging` Git branch, and runs `scripts/staging-preview-attest.mjs` inside Vercel's in-memory `env run` scope. It verifies the staging Supabase issuer/database host and frontend staging API origin. No credentials are printed, and it cannot update envs, deploy, or migrate. A green attestation does not verify the service-role key's project provenance, staging migration ledger, matching deployments, or authenticated Today workflows; these remain separate gates.

The `.github/workflows/preview-database-url-drift.yml` detector runs daily (07:00 UTC), on Preview `deployment_status`, and on manual dispatch, comparing each checked API deployment's effective database project ref from `/ready` against the canonical staging ref `qfbgdkbamfaasmtjfyru`. On drift it opens or updates exactly one GitHub issue (deduped by title) with the deployment, the expected ref, and the observed `/ready` output. Drift issues are filed unlabeled — the `type:bug`/`area:backend` labels do not exist as GitHub labels, and the first live dry run failed on them. Read-only: it never reads or changes any env var value. It exists because a stale Preview `DATABASE_URL` once made API previews answer `not_ready` on a database error (#945) with nothing detecting it until acceptance.

The `.github/workflows/storage-bucket-policy-verify.yml` check runs nightly (08:07 UTC) and on dispatch, asserting read-only that the Supabase `project-files` bucket is the only bucket, private (`public=false`), RLS-enabled, and carries zero Storage RLS policies — the dashboard-only state the Dec 19, 2026 bug-class audit (finding 3) found unverified from the repo — plus the `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` / `SUPABASE_STORAGE_BUCKET_PUBLIC` split-brain surface (finding 10, presence/match only, values never printed). Staging verifies with the existing `STAGING_DATABASE_ADMIN_URL` environment secret; production verifies on dispatch with `include_production=true` behind the owner's production-environment approval using `DATABASE_ADMIN_URL`. Scheduled production fails BLOCKED until the repo-level `PRODUCTION_STORAGE_VERIFY_DATABASE_URL` secret is provisioned, because the production environment's per-run approval cannot run unattended — a skip is never a pass. Provisioning is the secret-rotation storage-verify reader extension (#1477): staging rehearsal job (create/prove/drop, stores nothing), then the production job behind Billy's approval click creates `tradeos_storage_verify_reader` (SELECT on `storage.buckets` only) and stores the repo secret; see `docs/SECRET_ROTATION_RUNBOOK.md`. Not wired into `/ready`; no writes anywhere.

The Suite B Storage policy-matrix probe (`scripts/storage-policy-matrix-probe.mjs`) exercises the anon / authenticated / service-role matrix against the real Storage REST API with synthetic, self-cleaning `policy-matrix/<run-id>/` objects: `.github/workflows/storage-policy-matrix-local.yml` boots a disposable local Supabase stack on PRs touching storage code or migrations, and `.github/workflows/storage-policy-matrix-staging-probe.yml` runs nightly plus on dispatch against staging (ref pinned, production refused), BLOCKED fail-closed until the owner provisions `STAGING_SUPABASE_ANON_KEY` / `STAGING_SUPABASE_SERVICE_ROLE_KEY` in the GitHub staging environment. The app-layer companion (foreign/read-only proxy and upload-action denials before any service-role touch) lives in the web route/action tests beside the proxies it covers.

The `.github/workflows/f3-supplier-price-refresh.yml` scheduled sync runs weekly (Mondays 12:17 UTC) plus on manual dispatch. It is the F3 costbook refresh cadence owner: a dry-run report that computes the 47802 per-supplier lapse calendar (90-day window, 14-day lead), fetches Jones & Sons through the wired fetcher, identity-checks Menards rows with a resolved product-page identifier (`identifier_verified`, no price provenance or fresh date), records structured blocked/unverifiable outcomes for the remaining suppliers, uploads the report artifact, and opens or updates one deduped lapse-alert issue when rows are lapsed or inside the lead window. It never writes the price corpus; verified rows land only through a reviewed PR per `docs/operations/f3-supplier-price-refresh-runbook.md`.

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

## Dependabot required-check hygiene (2026-10-28)

The Docs consistency job remains required and runnable for Dependabot patch PRs. The PR-body ten-section check applies to human-authored PRs; Dependabot-authored PRs are exempted only from that formatting step by PR author identity. Workflow validity, docs ownership, preflight, autonomy and dependency review are not bypassed. This prevents false red checks without converting missing checks into successful release evidence.

## P0 staging migration history reconciliation — issue #811 (2026-10-28)

The reviewer-gated manual workflow `reconcile-staging-invoice-expand.yml` is the sole proposed fix for the historical Supabase/Prisma invoice expand collision. It proves SQL provenance and actual schema/data state before invoking `prisma migrate resolve --applied` **for that one already-executed migration only**. It does not call `prisma migrate deploy` or change production. Dispatch must originate from `main` with exact typed confirmation and a successful `staging` Environment approval. The normal deployment remains separate and blocked pending legacy invoice-writer retirement evidence. Record the outcome under issue #811; require 47 applied, 0 unfinished and legacy columns intact before planning the remaining migrations.

For the later staging invoice contract/drop-column migration, independently verify old-writer retirement, record approved main SHA in `STAGING_INVOICE_WRITERS_RETIRED_SHA` under the protected staging Environment, and dispatch the existing migration workflow with `APPROVE_INVOICE_CONTRACT`. Both conditions are required; reconciliation alone never authorizes legacy-column removal.

Deploy workflow pooler support — 2026-10-29: `.github/workflows/deploy-staging-migrations.yml` now accepts the staging Transaction pooler host in addition to the direct host, with the same project-ref-suffixed username requirement as the reconcile workflow, and converts a verified Transaction-pooler URL to session mode (port 5432) for `prisma migrate deploy`; psql checks keep the secret as-is. The invoice-expand reconciliation completed 2026-10-29 (47 applied, 0 unfinished, legacy columns intact); 14 migrations remain, and the contract migration still requires the writer-retirement attestation before dispatch.

## P0 canonical staging smoke identity — 2026-10-30

For beta browser acceptance, `.github/workflows/staging-orchestrator.yml` passes the verified nonproduction `TradeOS Beta Smoke` organization UUID `9814bd72-626a-42f4-8871-cd755cb9d685` to `.github/workflows/beta-evidence.yml`. The bootstrap checks the authenticated Settings API `orgId`, never editable Settings DOM text; missing or mismatched tenant identity is a hard failure. Run 40962013890 failed this identity stage after successful migration/deployment preflights; no four-viewport PASS is claimed. Confirm the configured smoke identity's membership before rerunning evidence.

## Team & Time source restoration and role boundary review — 2026-10-30

PR #827 adds `20261030004500_team_time_foundation` and `20261030005500_team_time_integrity` before `20261030010000_force_team_time_rls`. The FORCE migration now throws on missing tables; no later creation can silently escape enforcement because the migration was marked applied on a no-op. Source for staging Edge Function v6 is recorded under `supabase/functions/team-time/` as a **candidate** with complete bounded pagination (not yet deployed); a Jest VM harness exercises the actual source with fake bearer JWT/user memberships, org boundaries, shift lookups and assignment checks. Admin/service-role bypasses PostgreSQL RLS, so the test contract explicitly treats function authorization as mandatory instead of claiming FORCE provides service-role tenancy. Protected staging migration approval, role/policy review, authenticated staging testing and production activation remain separate gates.

## P0 Customer → Project staging evidence repair — 2026-10-30

Hosted staging run 41007794872 reached 1440px authenticated capture but failed because `capture-evidence.mjs` expected only the hidden Customer ID, while the Project creation form can also render the general selected-Customer control. The bounded harness repair accepts either legitimate form state **only when its value exactly matches the newly created Customer ID**, then requires the Project API to persist that same ID. S052 still requires resolved hidden context for ServiceAddress continuity. This change alone does not constitute four-viewport PASS and does not alter runtime auth, RLS, or production schema.

## Issue #885 — protected staging Expense migrations (operator gate, 2026-11-02)

The Expense migration release is **not** the regular broad staging migration dispatch. Staging already records the accepted-proposal Job handoff from PR #810, while `main` carries the Job Expenses baseline and PR #891 carries the payer and receipt/audit follow-ups. Read-only reconciliation found **66/66 shared migration SQL checksums matching**, an intact applied handoff schema/index with enabled+forced Jobs RLS, **67 completed/0 unfinished** staging Prisma records, and a private `project-files` receipt bucket. Expense tables do not yet exist in staging.

The new main-only manual `.github/workflows/staging-expenses-migration.yml` and `scripts/staging-expenses-migration.mjs` provide an intentionally narrow, protected path for **only three pinned Expense SQL files**. Its `preflight` is read-only; `apply` requires a passing exact-source-SHA preflight, the staging Environment reviewer, exact protected `STAGING_EXPENSES_APPROVED_SHA`, and explicit `APPLY_STAGING_EXPENSES` confirmation. It runs reviewed SQL with trusted main Prisma tooling, never source-branch code or production credentials, and shares the existing staging migration concurrency group. It rejects unknown ledger entries, checksum drift, partial Expense schema, weak RLS, and unrelated pending migrations. Do not stamp or repair migration history by hand.

**Sequence:** independent infrastructure PR review/merge → reviewer-approved protected preflight → separate approved staging apply → postflight proving exact inventory, forced Expense/event RLS and append-only audit → matching staging API-first/web runtime identity → authenticated owner/technician, cross-tenant and receipt browser acceptance → final feature PR review/merge. This runner does not authorize merging PR #891 or production migration. Full operator instructions: [Protected staging Expense migrations](operations/staging-expenses-migrations.md).

## PR #933 review repairs

Keep the existing PR/branch for the PDF beta evidence lane. Its foreign Proposal probe must prove owner/admin access in a pinned separate synthetic tenant before and after the smoke-account denial; absent proof remains FAIL. Dedicated foreign-owner secrets are prerequisites, not provisioned by this source repair. Exact-release PDF renderer CI results must be retained before the cohort decision. No product authorization, schema, migration, deployment or release state changes.

## Staging runtime identity parity review — 2026-11-09 (draft PR #958)

Draft [PR #958](https://github.com/404TradeOS-LLC/TradeOS/pull/958) ports the already-existing staging `/ready` public database project-ref contract and the project-bound staging pooler/session-mode preflight onto current `main`. It does not alter schema, tokens, migrations, or deployed runtime. The checked Git trees differ in 23 actual files (despite 79/27 divergent commits). Staging Vercel web/API aliases still target `c800425f`, not main `c1b3cb0e`; Vercel metadata reads return 403. The earlier protected Nov 7 runtime attestation passed for the older deployment and cannot certify a new SHA. Retain draft and reviewer gate before an authorized staging-only promotion; live contractor beta acceptance remains blocked.


### PR Commander unattended execution proposal (PR #967, 2026-11-11)

A draft workflow change proposes optional scheduled write execution gated by **both** `TRADEOS_PR_COMMANDER_WRITE_ENABLED=true` and `TRADEOS_PR_COMMANDER_UNATTENDED_ENABLED=true`. Until the change passes hosted checks, review, a verified manual armed run, and explicit owner activation, scheduled sweeps remain read-only. No migration, staging, production, review, or branch-protection gate is relaxed. See [PR Commander configuration](PR_COMMANDER_CONFIGURATION.md).

## Staging evidence fixture repair — 2026-11-12

Runtime parity was restored by #971/#973: API/web staging source `3146a920`,
matching public binding evidence and Team & Time v7. Orchestrator `43130359603`
passed database/deployment/runtime gates but failed the exact smoke-organization
assertion after login. The bounded follow-up selects the existing synthetic
TEST_STAGING owner credential pair, pins verified TEST Org UUID and label, and
retains the unchanged authenticated tenant check. No credentials are read,
rotated or copied; no memberships change. Review, CI and a fresh correlated
staging run remain required before acceptance can pass.

Production migration target preflight also rejects decoded `host` query keys,
including percent-encoded spellings, because Prisma gives that parameter
precedence over the validated URL authority. Approved direct and session-pooler
connections retain their existing validation; errors never include credentials.

The main-only, protected staging [actual public database restore rehearsal](operations/staging-database-restore.md) retains only sanitized seven-day evidence; raw backups stay ephemeral and source access is read-only. Passing this workflow does not certify Auth/storage or production recovery. Actual `tradeos_private` dependency DDL is included without private table data; its restored tables must be empty. Disposable service logging is disabled so cleanup cannot publish failed SQL. The dark [backup workflow](operations/BACKUP_NIGHTLY_WORKFLOW.md) (`backup-nightly.yml`) dumps the DB and exports storage objects, age-encrypts both, and copies them to a dated Cloudflare R2 prefix with `pg_dump` pinned to PostgreSQL 17 (PGDG); the Dec 29 schedule/alert/retention change adds the nightly schedule (06:17 UTC, both targets), a 26 h freshness watchdog + deduped alert issues, and planner-bounded retention pruning, and introduces the reviewer-free, main-only-branch-policy `backup-production` environment for the unattended production backup job (the decrypting drill stays on reviewer-gated `production`). It merges dark: every scheduled job is gated on the repository variable `BACKUP_NIGHTLY_ENABLED == 'true'`, so nothing runs on schedule until Billy enables R2, places the backup secrets himself, a manual drill passes green from main, and he sets that variable; until then manual dispatch fails closed and RPO is not met. Dec 31: all five R2 jobs set rclone `no_check_bucket=true` + region `auto` because the R2 token is bucket-scoped to the pre-existing bucket and cannot CreateBucket.

## Crew GPS staging readiness

The [crew GPS staging acceptance runbook](operations/staging-crew-gps.md) records the exact candidate and separates protected migration verification from matching Edge and web deployments, authenticated two-tenant coverage and the payroll CSV check. The existing PR Commander attestation still requires an exact-head passing run.

## ABC catalog capacity checkpoint

Treat a database-capacity pause as an incomplete run. Restore verified headroom before resuming a saved item checkpoint against the same database; a new disposable workflow run cannot resume an old database. [Import runbook and evidence](architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md#capacity-guard-for-future-runs). To run or resume the import, follow the [ABC catalog import runbook](operations/ABC_SUPPLY_CATALOG_IMPORT.md). Hierarchy seeding checkpoints per page (`hierarchy_checkpoint_page`, run 49282504286 stalled at 161/183), so a mid-seed stall resumes at the next seed page; before the first dispatch with those columns, an operator applies `app/scripts/sql/abc-layerbase-hierarchy-checkpoint.sql` to the Layerbase database (preflight fails closed otherwise).

## ABC catalog live RLS proof — #1331 thread-11 (2026-12-15)

The #1331 thread-11 live RLS proof now has a dispatchable runner: `.github/workflows/abc-catalog-rls-evidence.yml` (manual `workflow_dispatch` only, job gated to `main`, exact confirmation `RUN_ABC_CATALOG_RLS_EVIDENCE`). It runs only `app/tests/abc-stored-catalog-rls.integration.ts` — forced RLS and grant shape on the four catalog tables, shared-catalog reader access, reader write denial, and writer synthetic-row insert/update behind the transaction-local flag — against the Layerbase staging catalog, reading `ABC_CATALOG_READ_DATABASE_URL` and `ABC_CATALOG_WRITE_DATABASE_URL` from the `abc-sandbox` environment. Pass criteria are fail-closed: a missing secret fails the step before Jest runs, and the result check requires at least one passed test with zero failures and zero pending/skipped tests, so the suite's skip-without-URLs behavior can never read as a pass. This workflow is the deliberate #1271 §2 exception that lets the reader URL into a GitHub environment; it stays out of the import workflow. Current blocker: the reader secret is not yet placed in `abc-sandbox` (owner action), so the proof has not run — do not mark thread-11 closed until a green dispatch on `main` is recorded.
The #870 check 7 logo backfill dry run now has a governed staging operator shell: `.github/workflows/logo-backfill-staging-evidence.yml` (manual `workflow_dispatch` only, job gated to `main`, exact confirmation `RUN_870_LOGO_BACKFILL_DRY_RUN`, runs inside the `staging` environment). It proves the database identity is the staging project `qfbgdkbamfaasmtjfyru` before running anything, probes the org's logo state read-only, then runs `app/scripts/backfill-pdf-logo-references.ts` without `--apply` and asserts `writes=false`, plus the focused PDF-logo suites. `SUPABASE_SERVICE_ROLE_KEY` is deliberately absent from the staging environment, so a storage-URL-only logo reports `skippedUnverified`; TLS is `sslmode=require` (verify-full failed closed on dispatch 50735623451; Supabase CA pinning is separate hardening); see the governance boundary section before widening scope.

## S055 implementation auto-started — 2026-12-21

S055 (sole READY after S058/S064 DONE, governance PR #1540 `f455c516`) implementation auto-started the same evening from the deduped chain-prep lane: bounded `s055` Beta Evidence scenario (38 checks — creation refusals, cent-exact freeze, portal review at 1440/1024/768/390, portal-UI signature with attribution, terminal-refusal and concurrent sign/void matrix, audit history, signed/voided PDF truth staff + portal, technician 403, other-customer and cross-tenant denial with run-created foreign-contract positive control, no downstream invoice, ADR-007 no-overclaim copy) plus reproduced voided-state copy repairs in the staff and portal contract pages. No new secret names, status, schema/migration, role/permission, or auth/RLS change; decline/expiry remain unclaimed per the readiness contract. S055 is not DONE until the retained full `s055` staging run passes after merge + staging promotion (nine-file delta exact, deployment guard checked, `BETA_RC_DEPLOYMENT_SHA` updated). S066/S067 evidence wait repair merged as PR #1541 (`9066e877`); both stay IN_REVIEW until retained PASS. S077 implementation merged as #1568 (`e834100f`); the retained-evidence `s077` Beta Evidence scenario (staging-only, synthetic TEST Org, exact SHA correlation, redacted inspect, seeded invite/portal email legs, reset invisibility, technician/foreign denial, operations page at four widths; audit/flag-off/unseedable legs recorded as exact gaps per `docs/testing/S077_OPERATOR_EVIDENCE.md`) dispatches only after staging promotion, migration apply, and `OPERATOR_CONTROLS_MUTATIONS_ENABLED` enablement on staging. S077 is not DONE until that retained run passes. Beta posture unchanged: founder dogfooding only.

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
Audit finding 17 — data integrity + schema drift (2026-12-27, held draft PR #1707, `status:do-not-merge`, not merged/deployed): polymorphic Comment/Attachment/Notification/Activity/TagAssignment writes resolve the `entityType`/`entityId` subject against its owning table with the caller's org in the predicate before inserting (`app/modules/intelligence/entityOwnership.ts`; foreign subject, parent comment, or activity-event link = 404, nothing written), and attachment storage references must be generated objects under `organizations/<orgId>/` (or the subject project's generated prefix) with matching Supabase object URLs (400 otherwise, mirroring finding 9). Schema drift is frozen in `app/prisma/schema-drift-baseline.json` (14 migration tables with no Prisma model; 14 partial unique indexes incl. `uq_portal_payment_attempts_one_active_per_invoice`; measured migrate-diff drops: 13 tables, 49 indexes, 1 column) and `app/scripts/schema-drift-guard.cjs` fails migration-safety CI on any new drop, statically and against a real migrated PostgreSQL 16. No schema change, no migration staged or applied. Follow-up: model the 14 tables, shrinking the baseline each time.

Note (2026-12-28, governance split from Train C batch 5): sprint status reconciliation from #1655 lands governance-only — S094 sole READY (evidence re-run gated on serving return), S102/S103 corrected PLANNED→IN_REVIEW (implementation merged, evidence owed, no promotion ahead of S094), S101 stays PLANNED. See `docs/SPRINT_BACKLOG.md`.

Note (2026-12-29, integration C-M4): #1631 enable stack merged dark via integration batch; flags OFF, leads dark, staging proof post-merge, production click remains Billy's. Nothing enabled or sent.

Note (2026-12-29, Tier 2 batch C, held draft): #1731/#1732 late-bot P2 fixes (backup restore listing root, ABC delta total reconciliation, conflict-safe note dedupe, outbox flush retry timer, recipe provenance locking) are prepared as a held draft; no merge, dispatch, enablement, or send.

Note (2026-12-30, S097): the bounded `s097` customer portal Beta Evidence scenario (draft PR #1621, prepared 2026-12-23) was rebuilt onto current main and merged dark — operator-triggered, staging-only, exact SHA correlation, delivery-dispatch/expiry-passage legs gap-exact, raw portal token never in artifacts. S097 is `IN_REVIEW`, not DONE: the retained full `s097` staging PASS at the exact promoted SHA is still owed, behind the S094 evidence order; S094 remains sole READY. Nothing sent or enabled; beta posture unchanged: founder dogfooding only.

Note (2026-12-31, S085/S086/S087 DONE, Lane C): PR #1798 merged `40b50586` — documented-provenance pilot audit, governed Athena estimate action plan/apply gate, and operational action certification matrix, each own flag OFF + production-fenced, unwired. S085/S086/S087 DONE on merged evidence per merged=DONE; licensed pilot data, browser/staging certification, and every enablement word remain post-hoc Billy-gated. Production untouched, nothing sent/paid, Render not synced by this lane.

Note (2026-12-31, S082/S083/S084 DONE, Lane B): PR #1801 merged `b6722847` — Carter catalog-only ingest enforcement + `sourceUrl`/`catalogOnly`/`handling` review provenance (live, no flag), governed supplier SKU matching and deterministic Costbook-to-Knowledge export as dark unwired cores (own flags OFF + production-fenced). S082/S083/S084 DONE on merged evidence per merged=DONE; retained staging evidence, connector/export wiring, and every enablement word remain post-hoc Billy-gated. Production untouched, nothing sent/paid, no price promoted.

Note (2026-12-31, S075 DONE, Lane A): PR #1800 merged `55e40dcf` — legacy project-file rows without `storagePath` whose saved URL points into the private `project-files` bucket now resolve through the single pinned-path rule (authenticated proxy read, exact derived-object delete, configured-origin pin, cross-project/untrusted/foreign-project URLs fail closed, never rendered direct). With PR #532 (`cd304359`, private-by-default bucket + proxy) already merged, S075 is DONE on merged evidence per merged=DONE; deployed bucket posture stays with the existing nightly verifier/staging policy-matrix lanes as post-hoc follow-up. Production untouched, nothing enabled/sent/paid.

Note (2026-12-31, S088/S089/S092/S093 DONE, Lane D): PR #1804 merged `3d299400c` — financial actuals from recorded expenses, expense quantity/rate + approved change-order attribution, beta tenant lifecycle tooling, and support feedback triage, each own flag OFF + production-fenced, additive migration manifest 134, live RLS coverage added. DONE on merged evidence per merged=DONE; staging apply, certification, and every enablement word post-hoc Billy-gated. Production untouched, nothing sent/paid.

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

Audit remainder (2027-01-01): staging evidence must attest via `GET /staging-attestation` (revision + DB readiness + flag verdicts), not web `/` 200. Scaffolding flags (S083/S086) are excluded from enablement until wired.

> Jan 1, 2027: nightly workflow browser job is named for what it runs — static a11y, target guards, Playwright `--list`; it is not signed-in release evidence.

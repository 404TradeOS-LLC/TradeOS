---
status: current
owner: platform
last_verified: 2026-12-30
source_of_truth: true
related_code:
  - AGENTS.md
  - docs/ENGINEERING_COMMAND_CENTER.md
  - docs/CURRENT_STATE.md
  - docs/ROADMAP.md
  - docs/SPRINT_BACKLOG.md
  - docs/SESSION_HANDOFF.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
---

# TradeOS Bible

## Sprint completion doctrine — merged = DONE (Billy, 2026-12-30 13:42 EST)

Billy removed sprint evidence/certification gates as DONE and sequencing blockers. A sprint whose implementation is merged to `main` is `DONE`; retained browser/staging evidence, certification, and pixel acceptance are post-hoc follow-ups recorded in `docs/SPRINT_BACKLOG.md`, never a reason to hold the next sprint or keep a merged sprint `IN_REVIEW`/`READY`. This supersedes the successor-backlog completion definition below (2026-09-22: DONE requiring retained browser evidence) and every dated section that keeps a merged sprint open pending evidence. Applied 2026-12-30: S048, S061, S062, S063, S094, S102, and S103 are DONE on merged evidence with post-hoc certification owed; S097 is sole `READY`. Unchanged: hard gates (money, passwords/secrets, production enablement/livemode/sends/payments, production-data deletion beyond clearly synthetic records, pushing straight to `main`, Crowell Condo Two stop, production-environment approval as Billy's click), the merge bar, the at-most-one-`READY` invariant, budgets/sample floors, and DONE ≠ enabled. A sprint with unmerged remainder is not DONE under this rule.

## Autonomous execution authorization — PR #979 (merged 2026-11-13, `e30b8d4a`)

Founder-directed continuous execution means a coordinator may complete consecutive **independently eligible** bounded missions within the existing authorized workstream, running the canonical startup and completion flows separately for each. It does not promote blocked or unready numbered sprints, waive product decisions, or imply unattended execution without a configured runtime. The sole executable flow remains `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`; `AGENTS.md` explains tool recovery and standing routine-work authorization. Protected merges and releases retain their separate gates.

## S081 completion and S094 readiness — 2026-12-23

S081 — Persisted organization pricing policy is DONE: the retained full non-production `s081` Beta Evidence run 51391296361 passed Overall on staging `2099044a` on 2026-12-23 (full/staging/synthetic TEST Org, exact SHA correlation), after implementation #1571 (`c7020093`) and staging migration run 51388207672, with one gap-exact not-exercised record retained verbatim (`prior-suggestion-not-restorable`; same-SHA test proof, S068/S069/S077 precedent; see backlog S081 Evidence). The Dec 11 decision stands exactly: fresh estimates start at 0%, policy never auto-applies, explicit author apply records the applied-policy snapshot. Production migration approval remains Billy's click. Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

S094 — Critical workflow performance budgets is promoted to `READY` by a governance-only readiness PR from current `main` `c7020093`. Its dependencies S052, S053, S054, S055, S056, S057, S058, S059, S060, and S076 are DONE, making it the lowest-numbered `PLANNED` sprint with satisfied dependencies (S097 next behind it in backlog order; prior records naming S097 next behind S081 overlooked S094 and are corrected by this promotion); live overlap found only open PR #1572 (CodeRabbit post-merge doc, disjoint scope) and no S094 branch or lane. Overlap classification is `NEW_WORK_REQUIRED`: the S076 journey registry, p95 budgets, and allowlisted signals exist, but no representative-fixture measurement, Costbook cold/concurrent sampling, rendered loading budget, wired failure threshold, or per-budget regression ownership exists. The bounded contract verifies or tightens the S076 budgets with synthetic-fixture evidence only — never loosening a budget to pass, no vendor/spend, no paging, no production load or real-customer workload. See `docs/architecture/S094_CRITICAL_WORKFLOW_PERFORMANCE_BUDGETS_PLAN.md`. S094 is the next eligible sprint.

## S077 completion and S081 readiness — 2026-12-23

S077 — Retry and dead-letter operator controls is DONE: the retained full non-production `s077` Beta Evidence run 51303449186 passed Overall on staging `19b67d57` on 2026-12-23 (full/staging/synthetic TEST Org, exact SHA correlation), after implementation #1568 and scenario #1569, with five gap-exact not-exercised records retained verbatim (each unseedable or unobservable over HTTP with same-SHA test proof, S068/S069 precedent; see backlog S077 Evidence). Production migration apply and production mutation-flag enablement remain Billy's clicks; operator mutations stay default-off in production until then. Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

S081 — Persisted organization pricing policy is promoted to `READY` by a governance-only readiness PR from current `main` `644034d5`. Its dependencies S053/S058 are DONE, making it the lowest-numbered `PLANNED` sprint with satisfied dependencies (S097 next behind it in backlog order); live overlap found only open PR #1563 (Athena canonical-frames UI, disjoint scope) and no S081 branch or lane. Overlap classification is `NEW_WORK_REQUIRED`: pricing preview is calculation-only and the org default markup is only the Dec 11 tap-to-apply prompt suggestion — no persisted, versioned, effective-dated policy with audit, rollback, or applied-policy snapshot exists. The bounded contract preserves the Dec 11 decision exactly (fresh estimates start at 0%, policy never auto-applies and mutates no existing estimate; it is the governed source of the suggestion, legacy default as fallback), with one active version per org, rollback-as-new-version, append-only audit, and additive schema only — no tax policy, no tiers, no price floors, no Athena auto-pricing, no portal exposure. See `docs/architecture/S081_PERSISTED_ORGANIZATION_PRICING_POLICY_PLAN.md`. S081 is the next eligible sprint.

## S076 completion and S077 readiness — 2026-12-23

S076 — Product SLO and error-budget instrumentation is DONE: the retained full non-production `s076` Beta Evidence run 51287476172 passed on staging `7fb64911` on 2026-12-23 (full/staging/synthetic TEST Org, exact SHA correlation, Overall PASS; `/ready` `slo` block covering 7 named journeys), after implementation #1561, scenario #1565, and capture-race repair #1566 (first evidence run 51283767147 failed on a canonical 768 finalize race with the S076 step skipped — no S076 defect). Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

S077 — Retry and dead-letter operator controls is promoted to `READY` by a governance-only readiness PR from current `main` `3273e704`. Its sole dependency S076 is DONE, making it the lowest-numbered `PLANNED` sprint with satisfied dependencies (S081 next behind it in backlog order); live overlap found only open PR #1563 (Athena canonical-frames UI, disjoint scope) and no S077 branch or lane. Overlap classification is `NEW_WORK_REQUIRED`: the Athena, email, supplier, and scheduled-job retry/dead-letter seams are durable, but operator inspect/replay/audit controls do not exist, and S074 explicitly deferred them to S077. The bounded contract is org-scoped owner/admin redacted inspect plus guarded replay/dispatch-now/rerun only where provably safe, terminal email mark-reviewed plus re-issuance guidance (never resend, preserving S074's bearer-material decision), a background job-run ledger, and append-only operator audit — additive schema only, no cross-tenant/platform operator, no password-reset row visibility, no payload retention, no webhook/suppression change (#927 stays separate), no new vendor or spend. See `docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md`. S077 is the next eligible sprint.

## S056 completion and S057 readiness — 2026-12-20

S056 — Project-to-job scheduling and dispatch certification is DONE: the retained full non-production `s056` Beta Evidence run 50551630512 passed 20/20 on staging `efe08088` on 2026-12-19 (job creation with service address, assignment accept/decline, deterministic conflict preview, reschedule persistence, Dispatch/Field visibility at 1440/768/390, foreign-job denial), after PR #1490 repaired the 390px Dispatch queue overflow; recorded by PR #1491 (main `8b687c23`). S074 is `IN_REVIEW` (implementation merged as PR #1472 on 2026-12-19 after Billy placed `EMAIL_OUTBOX_SEALING_KEY`; retained synthetic staging evidence still owed before DONE). Beta posture unchanged: founder dogfooding only until Billy reopens outside-contractor beta.

S057 — Mobile field execution certification is promoted to `READY` by a governance-only readiness PR from current `main` `8b687c23`. Its sole dependency S056 is DONE, making it the only `PLANNED` sprint with satisfied dependencies; live overlap found zero open PRs and no S057 branch or lane. S057 certifies the implemented field contract — assigned-work visibility, travel/arrival/pause/resume/completion lifecycle actions and their ineligible-state refusals, field notes, retry-safe errors, assignment scoping, audit events, owner/technician separation — with a bounded `s057` Beta Evidence scenario and retained evidence at 390/768. No new lifecycle state or transition, schema/migration, role/permission, auth/RBAC/RLS change, offline cache/sync claim, GPS, notification, timekeeping, or production mutation is authorized by this promotion. See `docs/architecture/S057_MOBILE_FIELD_EXECUTION_CERTIFICATION_PLAN.md`.

## S052 completion and S056 readiness — 2026-12-18

S052 — Customer and project vertical certification is DONE: the retained full non-production `s052` Beta Evidence run 50249491463 passed on staging 2026-12-18 (admin + inactive-membership denial, tenant isolation, capture at 1440/1024/768/390, artifact validation, credential scan), closing the evidence gate open since certification PR #637 merged. The owner-or-admin evidence-script amendment (PR #1466, Billy's choice over demoting the synthetic admin) and the reversible disabling of the older synthetic "Beta RC S052" org membership that won org resolution were the last two repairs; no production or real-customer data was touched and no secret value was read. S059 remains the sole outside-contractor beta evidence gate under Billy's Dec 14 decision (GO founder dogfooding, NO-GO outside beta until S052 + S059 close).

S056 — Project-to-job scheduling and dispatch certification is promoted to `READY` by a governance-only readiness PR from current `main` `355dcd3e`. Its sole dependency S052 is DONE, making it the lowest-numbered `PLANNED` sprint with satisfied dependencies; live overlap found only draft #1452 (disjoint forge-agent scope) and no S056 branch or lane. S056 certifies the implemented scheduling contract — project job creation with service address, technician assignment and accept/decline, deterministic conflict preview, schedule/reschedule persistence, Dispatch/Field visibility, owner/dispatcher versus technician boundaries, cross-tenant denial — with a bounded `s056` Beta Evidence scenario and retained evidence at 1440/768/390. No second calendar/scheduling model, schema/migration, new lifecycle state, role/permission, auth/RBAC/RLS change, route optimization, GPS, notification, external-calendar sync, or production mutation is authorized by this promotion. See `docs/architecture/S056_PROJECT_JOB_SCHEDULING_DISPATCH_CERTIFICATION_PLAN.md`.

## S059 completion and S074 readiness — 2026-12-18

S059 — Customer portal access and session certification is DONE, superseding the "sole outside-contractor beta evidence gate" sentence in the S052/S056 section above: amendment PR #1468 merged as main `f5d33b1a` (A4 low-permission identity verified before mutation; B6/E4 expired fixtures provisioned in-process against the verified staging database, digests only, rows deleted in cleanup; no TTL override or backdoor), staging promoted to `72c5ec6e`, and the full browser-evidence run 50258352150 PASSED with all 23 cases PASS and 0 blocked, recorded by PR #1470 (`9191ddec`). With S052 also DONE, both outside-beta evidence gates are closed; the beta GO decision remains Billy's (Dec 14 decision: GO founder dogfooding, NO-GO outside-contractor beta until he reopens it; nothing was sent to any outside contractor). S056 is `IN_REVIEW` (implementation merged as PR #1469, main `7eb45800`; retained `s056` evidence run still owed before DONE).

S074 — Durable authentication and portal email delivery is promoted to `READY` by a governance-only readiness PR from current `main` `7eb45800`. Its sole dependency S059 is DONE, making it the lowest-numbered `PLANNED` sprint with satisfied dependencies; live overlap found only draft #1452 (disjoint forge-agent scope) and no S074 branch or lane. S074 makes delivery of team-invitation, password-recovery, and customer-portal-access email retryable and observable: today issuance persists token digests but delivery is a fire-and-forget background send with the #927 journal row recorded best-effort after provider acceptance, so a failed or interrupted send silently loses the email. The bounded contract is a transactional outbox or approved equivalent written with issuance, idempotent dispatch, bounded retry and dead-letter per S038, durable provider correlation through the existing #927 journal, redaction (no plaintext bearer retention), and safe provider-failure behavior that never changes the issuance response. Issue #927's remaining gates — P1 journal-RLS disposition, signed staging webhook acceptance, production webhook activation — stay #927's and are not decided by this promotion. No production webhook or SMTP enablement, secret creation/rotation/placement, suppression activation, token-TTL or auth-policy change, provider change, or real-customer send is authorized; each needs Billy's explicit word. See `docs/architecture/S074_DURABLE_AUTH_PORTAL_EMAIL_DELIVERY_PLAN.md`.

## S073 readiness — 2026-10-05

S073 — Release-critical RLS coverage matrix is promoted to `READY` after the founder explicitly authorized the sprint and live overlap found no competing S073 PR or branch. S051 is DONE and supplies the release-critical journey inventory. S073 must reconcile those S052-S060 journeys against current schema/migrations and live PostgreSQL evidence; the older S041 inventory is precedent, not current certification. The bounded sprint may add a matrix, validator, and disposable-PostgreSQL tests only. It may not redesign RLS, add migrations, broaden roles/permissions, change portal identity semantics, or use application filtering as a substitute for database evidence. Any real policy gap must remain a named failing `GAP` until a separately governed security change is authorized. See `docs/architecture/S073_RELEASE_CRITICAL_RLS_COVERAGE_PLAN.md`.

S073 completion — 2026-11-22: implementation PR #1000 merged 2026-11-21 as `4d8f8a74`, landing the release-critical RLS coverage matrix, deterministic validator, and disposable-PostgreSQL same-org/cross-org evidence for the previously uncovered resources; portal request-context repair PR #1001 merged 2026-11-18 as `6f860f34`. S073 is DONE. No schema/migration, RLS-policy, role/permission, authentication, or product-behavior change shipped. S082's S073 dependency is satisfied; S082 remains BLOCKED until its full acceptance/evidence set is reconciled. No sprint is READY after S073; the next eligible sprint is NONE until a PLANNED sprint is promoted by a separate governance-only readiness PR.

S059 readiness — 2026-11-22: S059 — Customer portal access and session certification is promoted to `READY` by a governance-only readiness PR from current `main` `c430fd17`. Dependency S051 is DONE (PR #538); live overlap found zero open PRs and no S059 lane; the prior October readiness branch (PR #619, closed unmerged as superseded behind then-READY S053) was not reused. ADR-010 (Accepted) governs the magic-link model, which is implemented on main, and S073's live PostgreSQL evidence already covers the portal identity rows. The sprint certifies that implemented model — staff issuance, single-use redemption, customer-scoped session, revocation, expiry, replay denial, cross-tenant isolation — with retained authenticated browser evidence at 1440/1024/768/390 plus negative security evidence, without broadening customer authorization or retaining bearer material. No new customer identity/authorization model, RLS-policy, migration, role/permission, authentication, portal-principal, or production database change is authorized by this promotion; S054's separate portal decision is not a dependency. See `docs/architecture/S059_CUSTOMER_PORTAL_ACCESS_CERTIFICATION_PLAN.md`. Update 2026-11-23: implementation merged as PR #1032 (squash `0a3aeefe`); S059 is now `IN_REVIEW` with full acceptance still owed (browser-evidence workflow dispatch + B6/E4 staging-DB write access, both Billy-only). No sprint is currently `READY`.
S068 readiness — 2026-11-23: S068 — Change-order customer workflow is promoted to `READY` by a governance-only readiness PR from current `main` `bf23a3f5` on the founder's word ("promote every sprint that is ready"). S068 has no dependencies; live overlap rechecked 2026-11-23 found no competing lane (open PRs #1044, #1045, #1048, #1049, #1052, #1053 own none of the change-order scope). S068 certifies the implemented change-order contract (draft/approved/rejected state machine, portal review, audit, downstream visibility without mutating historical snapshots); S069 and S071 also have satisfied `Dependencies:` but stay `PLANNED` — the sprint-state validator allows at most one `READY` sprint at a time, so each gets its own promotion after S068 leaves `READY`. `Release certification prerequisites:` (S054/S059) are reference-validated only and do not block `READY`. No migration, role/permission, auth/RBAC/RLS policy, or production change is authorized by this promotion. See `docs/architecture/S068_CHANGE_ORDER_CUSTOMER_WORKFLOW_PLAN.md`. S068 is the next eligible sprint.
S069 readiness — 2026-11-24: S069 — Closeout and warranty workspace is promoted to `READY` by a governance-only readiness PR from current `main` `1388baae` on the founder's word ("promote every sprint that is ready"). S069 has no dependencies; live overlap rechecked 2026-11-24 found no competing lane (sole open PR #1066 owns no closeout/warranty scope). S069 is build work: no punch/closeout/warranty models exist on main, so the sprint builds the field-completion → punch/closeout documents → customer handoff → warranty record workspace, tenant-scoped and auditable, without inventing unsupported warranty promises. S071 also has satisfied `Dependencies:` but stays `PLANNED` — the sprint-state validator allows at most one `READY` sprint at a time, so it gets its own promotion after S069 leaves `READY`. `Release certification prerequisites:` (S057/S058) are reference-validated only and do not block `READY`. No specific migration, role/permission, auth/RBAC/RLS policy, or production change is authorized by this promotion. See `docs/architecture/S069_CLOSEOUT_WARRANTY_WORKSPACE_PLAN.md`. S069 is the next eligible sprint.
S071 readiness — 2026-11-24: S071 — Deployment identity and data-plane proof is promoted to `READY` by a governance-only readiness PR from current `main` `0d2ec04b` on the founder's word ("promote every sprint that is ready"). S071 has one dependency — S051, `DONE` through merged PR #538; live overlap rechecked 2026-11-24 found zero open PRs, no S071 remote branch, and no live S071 lane. S071 is contract + evidence-automation work: `/health` already reports `commitSha` and `/ready` already reports the non-secret `checks.database.projectRef` on main, but the expected SHA is operator-attested and the runtime publishes no environment or backend host — S071 replaces that with a runtime build/environment identity contract (commit, environment, backend host, non-secret data-plane identifier, fail-closed on mismatch). No secret fetched, decrypted, asserted, or retained; no production deployment or production data plane accepted; no new deployment pipeline, hosting change, or trust boundary. See `docs/architecture/S071_DEPLOYMENT_IDENTITY_PLAN.md`. S071 is the next eligible sprint.
S048 readiness — 2026-11-27: S048 — Beta tenant onboarding is promoted to `READY` by a governance-only readiness PR from current `main` `f9b2262a` on the founder's decision (beta starts Dec 1 with 1 outside contractor, Mike Lockler — Billy's word 2026-11-26 ~21:33 EST, contractor named ~21:58 EST). S048 has one dependency — S047, `DONE` through merged PR #397; live overlap rechecked 2026-11-27 found no competing lane (open PRs #1158 Athena alert email delivery and draft #1148 Figma token/component drift audit, both disjoint scope; no S048 remote branch). S048 prepares and executes controlled onboarding for the one named beta contractor — onboarding checklist, support path, feedback capture, and rollback plan — per `docs/architecture/S048_BETA_TENANT_ONBOARDING_PLAN.md`, using the existing S047 smoke suite, Beta Evidence harness, and invited-beta runbook. No second tenant, no rollout-date change, no migration, role/permission, auth/RBAC/RLS policy, or production change is authorized by this promotion; no launch approval (S050 owns it). S048 is the next eligible sprint. Update 2026-11-28: implementation merged as PR #1172 (squash `aabe94af`, 2026-11-28 03:28:31 EST; docs/operations S048 checklist, support path, feedback capture, rollback plan, execution record; live production `355f0ff3` / staging `e99b0c89` verified); S048 is now `IN_REVIEW` with full acceptance still owed — the Dec 1 onboarding execution and the founder-only confirmations (business name/contact, consent/limitations/data policy, support-contact confirmation, retention/deletion policy, rollback-target approval). No sprint is currently `READY`; next eligible sprint NONE. Update 2026-11-30: tester CHANGED — Billy is the Dec 1 tester himself (founder's word 2026-11-28 ~20:01 EST, tap "Just me instead of Mike"), in a fresh isolated contractor account (email recorded privately by the founder); Mike Lockler's onboarding is deferred, not cancelled — he is first in line for the outside-contractor proof (Gate B). S048 stays IN_REVIEW; the Nov 26 record naming Mike as the tester is superseded.

S072 readiness — 2026-11-29: S072 — Schema drift and readiness gate is `READY` since governance PR #1184 (2026-11-28), which promoted S071 to `DONE` on live evidence and flipped S072's status; that promotion recorded no plan, no readiness contract, and no Bible or Command Center section, and left the backlog's "Next Eligible Sprint" tail stale. A governance-only readiness repair from current `main` `a7fd847f` completes the record per protocol rule 3: sole dependency S071 is `DONE` through merged PR #1096 and live evidence (positive run 46212824726, negative 6/6); live overlap rechecked 2026-11-29 found the sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold) and no S072 branch or lane. S072 extends the existing `/ready` checks and adds a deployment-time migration-head gate: the runtime contract check generalizes the hardcoded 15-pair schema list into the frontend-critical contract derived from the S051 connection matrix, and a build-time manifest of the 93 tracked migration folders is compared against the target ledger through the existing privileged path — because the runtime role cannot read `public._prisma_migrations` by design. No migration is applied, rolled back, or reordered (S046 owns the runbook); no runtime-role ledger access is widened; no secret is handled. See `docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md`. S072 is the next eligible sprint. Update 2026-11-30: implementation in branch `feat/s072-schema-drift-readiness-gate` (base main `54f2f7aa`) — `/ready` now probes the 34-pair frontend-critical contract (the list held 13 pairs, not 15, and the inventory is 92 folders, not 93; both counts corrected in the plan and derivation record), a build-time migration manifest with a CI freshness check, and the shared manifest-vs-ledger comparison generalized into the staging orchestrator and staging deploy workflows and added to the production promotion path as a pre-deploy gate plus strict post-deploy verification. Evidence: health unit tests 12/12, script tests 14/14 + 4/4 + 5/5, disposable-PostgreSQL integration 5/5. S072 is DONE: Implementation PR #1186 merged 2026-11-30T09:46:50Z as squash `8de6b7e6` (head `71ed200b`, base main `54f2f7aa`); 37/37 exact-head checks green, 0 unresolved threads, CodeRabbit review dismissed after the TLS + missing-ledger repair (commits `ff1a5df6`, `71ed200b`). Live staging `/ready` evidence still owed after staging promotion.


Costbook Data Foundation reconciliation (merged 2026-10-04): founder-authorized non-numbered PR #628 landed on `main` as `8d37fdbe146a4b45c40c1d58a4c1e5678eee14cf`, extending the existing Costbook rather than creating a parallel pricing domain. Existing Supplier/SupplierProduct/SupplierPriceObservation, research-candidate, forced-RLS, Assembly/AssemblyItem, MaterialPriceAudit, and EstimateLineItem snapshot boundaries remain authoritative. The slice adds the 12-item canonical pilot identity/review contract, BLS OEWS benchmark fallback with explicitly inferred national ECEC benefit load, append-oriented supplier price evidence, and the trust-first PriceResolver/API contract. It does not change numbered sprint status.

Costbook review reconciliation (2026-10-05): the regional supplier evidence foundation from merged PR #531 and PR #628 may be surfaced through a bounded authenticated review workspace without changing pricing authority. Human canonical-identity review may update only the tenant-scoped `SupplierProduct.canonicalMaterialKey`; supplier observations remain evidence and do not become `Material.unitCost` or historical Estimate pricing by review alone. S082 remains mechanically blocked by S073 even though the stale PR #531 blocker has been resolved.

Governance reconciliation (2026-10-02): PR #520 is merged and PR #560's reviewed estimate-assist contract is landed. S053 remains `IN_REVIEW` until its authenticated browser certification passes, but external evidence availability is no longer a global development mutex. S064 is the active `IN_REVIEW` implementation sprint in draft PR #624. `Dependencies:` remains the mechanical implementation selector; `Release certification prerequisites:` block release/beta certification claims without freezing independent implementation when the upstream contract is already merged and repository-verified. Reproduced product defects, auth/RBAC/RLS or tenant-isolation failures, schema/migration failures, financial-correctness failures, and unresolved founder/product decisions remain hard blockers. The one-question estimate clarification interaction remains a product-design target until its persisted answer/regenerate contract is implemented and governed separately.


Sprint-state validation follows the same split: `Dependencies:` gate `READY` implementation eligibility, while `Release certification prerequisites:` are reference-validated but do not block `READY`. They remain release-certification constraints and must not be treated as implementation dependencies.\n\nThe TradeOS Bible is the canonical doctrine and operating index for TradeOS. It preserves why the company exists, what the product must become, how it is engineered, how work is executed, how the business grows, how founder decisions are made, and how all knowledge remains connected.

The Bible does not replace live implementation evidence or detailed supporting records. It binds them into one governed knowledge system for the founder, Claude, Codex, and future contributors.

## Operating Rule

After repository identity and worktree state are verified, every engineering or
product session starts its source-of-truth review here. The executable order is
owned by the canonical startup flow in
`docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`.

When an eligible `READY` sprint exists, the agent selects and executes it through `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`. The founder should not need to reconstruct a custom implementation prompt. If no numbered sprint is `READY`, the correct computed state is `Sprint ID: NONE`; agents must advance or repair already-authorized work, resolve blockers, or prepare a governance-only readiness promotion rather than inventing feature scope.

S005 completed the original operating-contract consolidation in PR #84, merged on
2026-08-06 as `7d1c48376861468122347e19c41f0a007d7b5fc9`. The Next Sprint
Protocol remains the sole executable owner of startup and completion; supporting
documents may define doctrine, lifecycle policy, or scoped additions only. The
repository-specific autonomous maintenance contract was strengthened later in PR #177, merged 2026-08-12 as `25ce0817b8a87a068348496fca12bd32230bfaf9`, without changing that source-of-truth hierarchy.

S006 — Lifecycle compatibility inventory is complete. PR #95 merged on
2026-08-10 as `5e59880aba24acbe943b03d1a34aa787cb7db801`, preserving an
authoritative compatibility inventory for the later S007-S012 normalization
sprints. Completion of S006 does not automatically promote any of those
`PLANNED` sprints to `READY`.

S007 — Project lifecycle normalization is complete. PR #261 merged on 2026-08-21 as `e736bb6b92ce00441f2e0863ef3c4d34174571be`, normalizing proposal-driven Project writes to the canonical lifecycle while retaining compatibility reads for historical aliases and avoiding destructive historical rewrites. S008 estimate lifecycle normalization is also complete: PR #264 merged on 2026-08-22 as `dee5f98f0b46e98782b887fca80a63e55800cd65`. S009 proposal lifecycle normalization is also complete: PR #267 merged on 2026-08-22 — new declines persist canonical `declined`, historical `rejected` rows remain compatible, and S007 Project side effects are preserved. S010 contract lifecycle normalization is complete: PR #276 merged 2026-08-23 as `fcbf1fff342053d854ad73667c54a5e44c1bbfb6`. `toDTO()` in `app/modules/contracts/service.ts` returns canonical `sent` in place of stored `pending_signature`, without a Contract schema migration or `sign()`/`void()` guard change — see `docs/architecture/S010_CONTRACT_LIFECYCLE_PLAN.md`.

S011 invoice lifecycle normalization is `DONE`: PR #283 merged 2026-08-24 as `6ca838d39d170fe520e16141e6e5213188f6d5f8`, followed by separate completion evidence. The shipped bounded implementation owns backend payment reconciliation correctness: serialize concurrent reconciliation per Invoice, aggregate valid recorded payments with cent-safe semantics, transition eligible fully covered `sent` or existing raw `overdue` invoices to persisted `paid` inside the existing request-scoped transaction/event boundary, enforce `billing.write` at the service boundary, and exclude persisted terminal invoices from unpaid/partially-paid/overdue follow-up queues. Overdue and partially-paid remain derived; payment-entry UI expansion is deferred; persisted `partially_paid`, a new overdue writer, `viewed` tracking, billing/payment-processor or portal redesign, unrelated Invoice mutation repairs, and S012 remain out of scope.

S012 Job lifecycle normalization is `DONE`: readiness PR #285 merged as `5264ad84202d832a93ba0a73cb2b291bd0965d46`, implementation PR #286 merged 2026-08-24 as `403d84cb6187b59cf468802977a19fbc847ce314`, and separate completion evidence records the shipped behavior. Its bounded implementation centralizes backend enforcement and documentation of the existing canonical Job transition graph across scheduling, dispatch, field work, completion, cancellation/reopen, and completed-only invoice readiness. It preserves the live `on_site -> completed` rule, current permissions, assignment/conflict validation, organization/RLS scoping, activity and required-event behavior, completion/readiness metadata, and request-scoped transactions. Dispatch attention remains derived and Job persistence remains the existing eight statuses; no new status, alias, migration, generic status patch, Dispatcher redesign, automatic invoice creation, billing change, Project-to-Job redesign, unrelated concurrency repair, or later sprint work shipped.

S018 — Customer portal authentication hardening is `DONE` after implementation PR #290 merged on 2026-08-24 as `6f2dd254c121855fa629d19da6bc0452cc9e6de7`; completion-evidence PR #292 records the exact-head verification. The current portal retains the existing authenticated Supabase session and protected bearer-authenticated API/RLS boundary; there is no separate customer token or identity model. The shipped bounded implementation adds finite local access-token expiry/claim validation, inactive-user session denial, and focused same-organization/cross-organization/RLS evidence while preserving the current route/API and request-session architecture. A new customer-auth product, public tokenized links, auth-provider replacement, RBAC/RLS redesign, or portal redesign requires a separate founder decision and was not shipped in S018. See `docs/architecture/S018_CUSTOMER_PORTAL_AUTHENTICATION_PLAN.md`.

The post-merge S018 handoff is reconciled in `docs/SESSION_HANDOFF.md`: S019 was promoted through separate governance-only readiness PR #295, implemented in PR #296, and merged on 2026-08-24 as `9291ccd58624326b1bb142d47d50f97f85b413e3`. Its implementation remained limited to the existing authenticated proposal boundary, including the known competing-transition race and its bounded transactional repair; separate completion-evidence PR #297 records the shipped result. S021 readiness was promoted through its separate governance-only lane, implementation PR #299 merged on 2026-08-24 as `514c94900263744ac8cf498c6b06da336e097512`, and completion-evidence PR #300 records the shipped result with server-derived invoice/payment presentation and no new payment architecture. Founder-decision PR #301 is merged: S014 is DONE through ADR-006 for canonical Brand Studio branding, S020's boundary is resolved through ADR-007 for bounded authenticated in-app contract acceptance, and S024 is DONE through ADR-008 for metadata-first AI retention/privacy/cost controls; the S020/S021 documentation now reflects that accepted boundary. S015 is `DONE` after implementation PR #310 and completion-evidence PR #312. S016 implementation PR #314 merged on 2026-08-24 as `e1618db5926134d4cc6ec9b4c05fd754f4b2ca2b`; its governance-only completion evidence records canonical Brand Studio branding at document-rendering seams, deterministic and safe fallbacks, trust-signal handling, contrast-safe PDF headers, exact-head checks, and the residual production/browser evidence limitation. S017 implementation PR #317 merged as `4b02c8257d7934a4e18d304ce9bdd8ba51878645` and corrective PR #319 merged as `8ebb1a84302eafcab529f3db2f93c63000a76ffe`; separate completion evidence records the fail-closed cleanup repair and repository verification. S020 implementation PR #322 and completion evidence #323 are merged; the implementation records organization-scoped expected-status hardening. S022 readiness PR #324, implementation PR #325, focused coverage PR #328, and completion evidence PR #329 are merged; S025 implementation PR #331 merged on 2026-08-25 with completion evidence in docs/architecture/S025_COMPLETION_EVIDENCE.md; S026 and S028 are DONE with merged implementation/completion evidence. S030 is DONE after implementation PR #341 merged as `d8e07606737de561b7cbed4e0be72ce875fae73c` and completion evidence PR #344 merged. S040 readiness PR #345 and implementation PR #346 are merged; completion evidence is recorded in `docs/architecture/S040_COMPLETION_EVIDENCE.md`.

S027 — Intelligent Costbook production readiness retains its founder-requested
readiness contract in the Sprint Backlog. Its original blockers PR #94, #95,
and #96 have merged. Its later-cited overlap, PR #128 (C004 equipment catalog
foundation) and PR #151 (Costbook hierarchy RLS/parent activity hardening), is
also resolved (#151 merged, #128 closed unmerged and superseded by merged PR #183).
Substantial further Costbook work has also merged through PR #183, PR #210, and
PR #216. PR #257 is the bounded dedicated readiness pass that reconciles that
current scope; it does not itself promote S027 to `READY`.

The dedicated S027 readiness pass is complete. PR #257 records a bounded supplier price-proposal concurrency repair: approval and rejection use an atomic, organization-scoped pending claim inside the existing transaction before Material/audit mutation. Only the successful claimant proceeds; a competing reviewer fails closed, and downstream failure restores `pending`. Supplier feeds remain review-first with no automatic Material pricing mutation, and the repair changes neither Costbook architecture nor permissions. PostgreSQL-backed integration verification closes the former RLS execution gate. PR #260 merged the standardized server-side catalog pagination/search/filter/sort contract. GitHub Actions S027 run `#22` then passed all 36 authenticated route/viewport captures at 1440/1024/768/390px, including keyboard focus, equipment mutation/error states, pricing preview, deployment immutability, and credential scanning. S027 is `DONE`; S036 is `DONE` after implementation PR #476 merged on 2026-09-08 as `96caffc8877f77b96f8c3ae099d147c839be355f`. Production application of the index remains separately gated by the documented maintenance window and cost-budget review.

Live queue reconciliation: S027, S037, S038, S043, and S047 are DONE with
merged evidence. S038 implementation evidence is recorded in
`docs/architecture/S038_COMPLETION_EVIDENCE.md`; S047 implementation evidence
is recorded in `docs/architecture/S047_COMPLETION_EVIDENCE.md`. S036 is now `DONE` after implementation PR #476 merged on 2026-09-08 as
`96caffc8877f77b96f8c3ae099d147c839be355f`; its repository evidence is recorded
in `docs/performance/S036_JOB_ASSIGNMENT_INDEX_EVIDENCE.md`. S044/S045 remain
blocked on production access. S049 (stale branch/PR/worktree retirement) is
`DONE`: a 2026-09-12 governance-only readiness promotion (PR #494, merged
`0b6f98ad`) reconciled live GitHub state and classified 23 remote branches
`SAFE_TO_DELETE` and 23 `REQUIRES_REVIEW`; agent credentials could not delete
refs, so the founder executed the deletions directly, and this session
independently confirmed all 23 were gone (and every other branch untouched)
via a live `origin` fetch before marking the sprint complete. That
reconciliation also flagged `feat/stripe-connect-payments` (no open PR) and
open PR #491 (`feat/stripe-billing-subscriptions`, a separate branch) as two
related Stripe billing items requiring a founder decision outside S049's
scope.

S047 implementation evidence is constrained to the existing Playwright seams:
the operator-triggered workflow now requires dedicated Preview/Staging
owner/admin and technician fixtures plus a distinct lifecycle auth account,
binds mutating golden runs to the approved web Preview host pattern, exercises
authentication lifecycle and resource-backed business flows, and always
retains available failure diagnostics. It fail-closes mutation outside
non-production or screenshot capture without sanitized-tenant confirmation.
It does not change product auth, authorization, schema, RLS, or customer-data
policy.

## Volume I — Vision

Canonical doctrine: `docs/bible/VOLUME_1_VISION.md`

Defines the mission, target contractor, product thesis, customer outcomes, market position, design laws, AI philosophy, and decision filters.

Supporting evidence includes:

- `docs/PRODUCT_SCOPE.md`
- `docs/product/TRADEOS_OWNER_EXPERIENCE.md`
- `docs/product/TRADEOS_UX_ADVANTAGES.md`
- `docs/product/FOUNDER_PREVIEW_EXPERIENCE_SPEC.md`
- `docs/research/CONTRACTOR_UX_RESEARCH.md`

## Volume II — Product

Canonical doctrine: `docs/bible/VOLUME_2_PRODUCT.md`

Defines roles, product domains, workflows, screen families, lifecycle expectations, AI behavior, permissions, mobile and accessibility principles, and product quality gates.

Detailed implementation truth remains in:

- `docs/CURRENT_STATE.md`
- `docs/DOMAIN_MODEL.md`
- `docs/WORKFLOW_LIFECYCLES.md`
- `docs/RBAC_MATRIX.md`
- `docs/modules/`

## Volume III — Engineering

Canonical doctrine: `docs/bible/VOLUME_3_ENGINEERING.md`

Defines architecture principles, tenancy, security, API and service boundaries, testing, deployment, observability, migration discipline, and engineering standards.

Detailed technical references remain in:

- `docs/ARCHITECTURE.md`
- `docs/API_REFERENCE.md`
- `docs/REPOSITORY_GOVERNANCE.md`
- `docs/DOC_OWNERSHIP.yml`
- `docs/decisions/`

Accepted ADRs remain active supporting references unless explicitly marked superseded, deprecated, or rejected.

## Volume IV — Execution

Canonical doctrine: `docs/bible/VOLUME_4_EXECUTION.md`

Defines how TradeOS work is selected, isolated, validated, reviewed, merged, released, handed off, recovered, and coordinated across people and AI agents.

Live execution state remains in:

- `docs/ENGINEERING_COMMAND_CENTER.md`
- `docs/ROADMAP.md`
- `docs/SPRINT_BACKLOG.md`
- `docs/SESSION_HANDOFF.md`
- `docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md`

The Next Sprint Protocol owns the sole executable startup and completion flows.
The legacy-named startup and completion checklists remain compatibility links,
not independent contracts.

## Volume V — Business

Canonical doctrine: `docs/bible/VOLUME_5_BUSINESS.md`

Defines market position, ideal customer, competitive differentiation, proposed pricing and packaging principles, sales, onboarding, migration, support, beta, launch, unit-economics frameworks, business risks, and founder decisions.

Research evidence must remain separate from doctrine. Final pricing, packaging, launch dates, revenue, CAC, LTV, and customer counts must not be presented as settled unless verified and approved.

## Volume VI — Founder

Canonical doctrine: `docs/bible/VOLUME_6_FOUNDER.md`

Preserves founder mission, ten-year intent, non-negotiables, trade-off rules, culture, decision boundaries, lessons, launch philosophy, manifesto, and reusable decision templates.

Founder decisions that block work must also be recorded in the affected sprint and, where architectural, in `docs/decisions/`.

## Volume VII — Knowledge Runtime

Canonical doctrine: `docs/bible/VOLUME_7_KNOWLEDGE_RUNTIME.md`

Defines how doctrine, implementation truth, research, decisions, current state, sprints, pull requests, merge evidence, and handoffs connect without duplication.

The Knowledge Runtime is review-first and read-only by default. It may retrieve, compare, trace, and recommend. It must not silently rewrite source-of-truth documents, runtime code, sprint status, or founder decisions.

## Source-of-Truth Layers

1. Bible volumes — doctrine, intent, standards, and decision boundaries.
2. `docs/CURRENT_STATE.md` — verified implementation truth now.
3. `docs/SPRINT_BACKLOG.md` — executable work queue and completion evidence.
4. `docs/ROADMAP.md` — strategic sequence and milestones.
5. `docs/ENGINEERING_COMMAND_CENTER.md` — current operating overview.
6. `docs/SESSION_HANDOFF.md` — immediate session continuity only.
7. Architecture, API, domain, RBAC, lifecycle, module, and deployment docs — detailed implementation contracts.
8. ADRs — decision rationale and status.
9. Research — supporting evidence, not product truth by itself.
10. Archive — superseded history, never current guidance.

## Conflict Rule

When two documents conflict, the agent must stop and identify which truth layer owns the subject. It must verify live repository and merged-PR evidence, correct the stale owner, and preserve unique historical evidence instead of guessing or duplicating the conclusion elsewhere.

## Maintenance Contract

- One subject has one canonical owner.
- Supporting documents link to the canonical owner instead of redefining it.
- The Next Sprint Protocol owns one universal startup flow and one universal
  completion flow; lane contracts may add requirements but may not restate or
  weaken those flows.
- One sprint runs per branch and pull request.
- Only merged evidence may mark a sprint `DONE`.
- Completing a sprint does not implicitly promote a `PLANNED` sprint to
  `READY`; readiness must be explicit in the backlog after implementation-dependency and
  overlap checks.
- A readiness promotion records scope, forbidden paths, named validation,
  dependency, pull-request, worktree, infrastructure, and founder-decision
  state so the next selection is evidence-backed rather than implied.
- Readiness promotion is a governance-only change that lands before the
  implementation branch; an implementation branch may not authorize its own
  sprint.
- Open PR overlap blocks a sprint from `READY` status when it owns the same implementation scope. Parallel evidence/certification lanes do not block a separate implementation sprint unless they expose a reproduced hard product/security/data defect.
- Every completed sprint updates its evidence and the session handoff.
- The session handoff ends with one mechanical resume contract containing
  `Sprint ID`, `Eligibility`, `Dependencies`, `Overlap check`, and `Startup
  prompt`; `Sprint ID: NONE` is explicit when no sprint is eligible, and the
  docs suite verifies the field order and computed sprint ID.
- Live external controls such as GitHub rulesets must be verified read-only
  before being described as current; their detailed evidence belongs in
  `docs/REPOSITORY_GOVERNANCE.md`.
- A zero-approval solo-maintainer posture must not weaken pull-request,
  required-check, up-to-date-branch, conversation-resolution, deletion, or
  non-fast-forward protections. ADR-009 permits a founder-authorized merge
  review when no independent maintainer exists, but it does not waive those
  technical gates or convert self-review into independent approval.
- Broad roadmap priorities do not override the numbered sprint queue.
- Agents may not invent replacement architecture when an existing source-of-truth contract applies.
- Destructive documentation consolidation requires an audit, preservation plan, and founder approval.


## S026 completion reconciliation

S026 — Estimate line-item ordering concurrency is DONE after implementation PR #334 merged on 2026-08-25 as b53510eff86899261134f957377e1ba65b60dbe2. The bounded implementation serializes persisted EstimateLineItem.sortOrder allocation on the parent Estimate row inside the existing request-aware transaction, preserving RLS, draft-only writes, pricing snapshots, source-key idempotency, and public API shapes. S027 is DONE after authenticated rendered Costbook evidence run `#22`; S036 is DONE after implementation PR #476 merged. S051 is `DONE` through merged PR #538 (merge commit `49cf31ce8badf8a3440792e0f9aa7a8a01026db`). S053 implementation is landed and its browser certification remains `IN_REVIEW`; S064 is the active `IN_REVIEW` implementation sprint in PR #624 under the certification-decoupling rule.


## S028 completion reconciliation

S028 — Estimate-to-proposal workflow verification is DONE after implementation PR #338 merged on 2026-08-25 as `dcc72796c1bfd945de1f8303062103c8e8c4690c`. The shipped bounded implementation adds additive estimate metadata, serializes estimate mutations and finalization on the parent row, preserves organization authorization/forced RLS and finalized-estimate immutability, carries verified estimates through proposal/PDF handoff, reports signed margins, and hardens the browser evidence harness. Repository verification passed app/web tests, typecheck, lint, builds, Athena contracts/smoke, integration/migration/RLS rehearsal, docs/governance, dependency review, and branch-currency checks. Residual authenticated production/browser evidence is environment-dependent and is not represented as repository incompleteness.


## S030 readiness reconciliation

S030 is DONE after implementation PR #341 merged as `d8e07606737de561b7cbed4e0be72ce875fae73c`; completion evidence is recorded in `docs/architecture/S030_COMPLETION_EVIDENCE.md`. The existing Dispatcher Workspace, Job routes, named lifecycle actions, dispatch-summary scope, organization/RLS boundaries, and declined-assignment reactivation are verified. Authenticated browser evidence remains environment-dependent; no new statuses, roles, route optimization, GPS, notifications, billing, or later sprint scope shipped.


## Live queue reconciliation — 2026-08-25

S028 is DONE through implementation PR #338 (`dcc72796c1bfd945de1f8303062103c8e8c4690c`) and completion evidence PR #339 (`cc2d6371aa29520dffc1f83bf86118c17f7b840c`). PR #332 is closed as superseded. PT-003 is merged in PR #342 (`164fe63867dceb265d80a0a61098c4c99315a3f3`) and persists finalized estimate pricing during proposal creation; PR #311 is merged in `80f5cd8ed5771f54f5c5f9f43823f81d9bbabd9d` with paid queue balances derived from persisted invoice status while preserving the existing manual mark-paid boundary. S047 is DONE through implementation PR #397 and completion evidence in `docs/architecture/S047_COMPLETION_EVIDENCE.md`.

The authenticated browser session is available for read-only verification, but the full estimate-to-proposal mutation proof remains environment-blocked until an explicit action-time confirmation permits creating test data in the existing workspace. S025, S026, S027, S030, S031, S032, S033, S034, S035, S037, S038, S040, S041, S042, and S043 are complete; S035 representative isolated plan evidence, completion evidence, and final status reconciliation are recorded in `docs/architecture/S035_COMPLETION_EVIDENCE.md` and PR #384. S037 completion evidence is recorded in `docs/architecture/S037_COMPLETION_EVIDENCE.md`; S038 completion evidence is recorded in `docs/architecture/S038_COMPLETION_EVIDENCE.md`; S043 completion evidence is recorded in `docs/architecture/S043_COMPLETION_EVIDENCE.md`. S047 and S036 are complete; S036 implementation PR #476 merged on 2026-09-08. S044/S045 remain blocked on production access. Keep S044/S045 deployment inventory, S046 migration gates, S048 beta selection, and launch approval independent.

## Successor backlog reconciliation — 2026-09-22

The first 50 sprint records are not a beta-readiness claim. A current-head
vertical audit at `9a27682a575f6c8b13337a61e88cdd7b838dcfe2` found a real,
substantial frontend/backend implementation and historical RC workflow evidence,
but no current-head certification for every contractor/customer journey. The
canonical findings are recorded in
`docs/reports/FRONTEND_BACKEND_VERTICAL_AUDIT_2026-09-22.md`.

`docs/SPRINT_BACKLOG.md` now owns S051-S100. S051 is complete; later certification and implementation tracks may advance independently only where the backlog explicitly separates `Dependencies:` from `Release certification prerequisites:`. Historical text below records the earlier S051 review state in draft PR
`#538`, which adds the executable connection matrix and drift checks. Static
validation does not certify rendered browser behavior or current-head browser
evidence. The successor definition of `DONE`
for a contractor-facing sprint requires the connected frontend/backend contract,
relevant permission and tenant-negative evidence, correct state refresh, and
retained browser evidence for its owned roles/viewports. (Superseded
2026-12-30 by the merged=DONE doctrine at the top of this Bible: merged
implementation is DONE, retained evidence/certification is post-hoc.) Later
sprints remain `PLANNED` or explicitly `BLOCKED`; their numbering is not
permission to bypass readiness promotion, open-PR overlap, protected decisions,
or production-access gates.


## S064 execution update — 2026-10-02

The numbered queue now separates implementation dependencies from release-certification prerequisites where explicitly declared. S053 remains `IN_REVIEW` until its authenticated browser evidence passes; this does not claim S053 complete. S064 is `IN_REVIEW` in PR #624 because implementation has started against the Assembly Catalog mapping and review-first estimate-assist contracts already provided by PR #520 and PR #560. S064 must not weaken Estimate Engine ownership, explicit review, provenance, setup-required handling, pricing truth, or tenant isolation, and any release claim depending on S053 remains blocked until S053 reaches `DONE`.

## S053 implementation update — 2026-09-22

S053 implementation is in PR #542. The current slice wires the existing structured estimate-assist draft/review/apply contract into the frontend while preserving the review-first Estimate Engine boundary. Browser certification remains pending.


## 2026-10-02 sprint reconciliation note

S062 Universal Create continuity is implemented on main through merged PR #629 (`6f6a0a6567c1413c837afc86b943c1c45f5f03e0`). It extends PR #615 only for the two authorized repairs: open the server-created Customer record and preserve context-free Job intent through Project creation into its Job workflow. S062 remains `IN_REVIEW` until retained browser, permission/tenant-negative, and refresh evidence satisfies the successor completion definition; S052/S056/S058 remain release-certification prerequisites. S063 readiness is bounded to continuity on existing Project-backed Lead, Customer, Task, Proposal, and derived CRM surfaces, without another CRM persistence model.


## 2026-10-03 S063 implementation boundary

PR #631 merged as `b25988a11a3a4b62551f5bc3091f5fd298da6684` for S063 implementation. It extends the merged Project-backed Lead, Customer, and derived CRM surfaces with bounded access to loaded pipeline/follow-up records and truthful existing Task assignment. Proposal acceptance remains owned by its existing lifecycle; Awarded links open the canonical Project. No second CRM model or release-certification claim is introduced. S063 remains `IN_REVIEW` pending successor browser/permission/refresh evidence; exact-head Web/docs/governance checks and merge are complete.

## 2026-10-02 S061 reconciliation note

S061 Today page structural completion is already implemented on current `main` through PR #585. The canonical four-part operating rhythm is Now / Needs you / Coming up / Money, and removed dashboard duplication must not be reintroduced. S061 remains `IN_REVIEW` until S060 release certification is complete.

## 2026-10-03 S066 readiness boundary

Readiness is merged through PR #633 and implementation PR #634 merged as `50fe143a31e245718cb97d31f4595883a156d84a`. See [S066 in the Sprint Backlog](SPRINT_BACKLOG.md) for the canonical status, scope, prerequisites, implementation evidence, and completion gate.


## 2026-10-03 S052 certification boundary

S052 Customer and Project vertical certification remains a certification-only lane over implementation already merged through PR #586 and continuity repair #629. Readiness PR #636 merged as `ee714a38c52ef59ab97d1218d70bdab2af2ad35f`; certification PR #637 merged as `16d297f70e8bd0d2e89b3506e06cd04cbfbd3a60`. The bounded `s052` Beta Evidence harness is therefore on `main`, but S052 remains `IN_REVIEW` until one retained full non-production run passes its owner/admin, Customer→ServiceAddress→Project, duplicate/validation, inactive-membership, cross-tenant, responsive, persistence/reload, and exact deployed-SHA contract. Missing matching deployment or dedicated synthetic fixtures must remain fail-closed evidence blockers and must not be converted into auth/RLS/schema/domain changes or production mutations.

## 2026-10-04 S067 scheduling continuity boundary

Readiness PR #642 merged as `3333414e6c5d7939b0a7446c261cc619ae2bbb3c`; draft PR #644 is the sole active S067 implementation lane. S067 remains bounded to continuity across the existing Job scheduling and Site Visit contracts. Job `scheduledStart`/`scheduledEnd`, active assignments, and the existing conflict-preview/schedule/reschedule backend remain the sole scheduling authority. A future site visit must be represented through scheduled Job work rather than a second calendar persistence model; captured Site Visit data may attach to that Job through the existing optional `SiteVisit.jobId` contract, which already enforces same-organization/same-Project unarchived-Job linkage. Project-only Site Visit capture remains valid when no Job context exists. S067 may refine existing Dispatch, Project, Field, Universal Create, and Site Visit frontend continuity, but it must not add schema/migrations, new lifecycle states, roles/permissions, auth/RBAC/RLS policy, GPS/route tracking, notifications, external-calendar sync, or a separate visit schedule model. See the Sprint Backlog for canonical status, implementation evidence, and completion gates.


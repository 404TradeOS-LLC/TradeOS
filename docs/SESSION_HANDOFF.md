---
status: current
owner: platform
last_verified: 2026-12-01
source_of_truth: true
related_docs:
  - docs/TRADEOS_BIBLE.md
  - docs/ENGINEERING_COMMAND_CENTER.md
  - docs/CURRENT_STATE.md
  - docs/SPRINT_BACKLOG.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
---

## Today Athena composer card + unified dark copper — 2026-12-02

- Branch `fix/athena-today-composer` (PR to open): Billy's word (Dec 2, phone screenshot of Today in dark mode) — the Athena block was the page title and did not look right. Today now carries a composer card below the greeting hero: no "Athena" title, no toggle, no attention cards inside it (they duplicated Needs You). The card is the TradeOS T-mark avatar (`/brand/mark-copper-1024.png`) beside an "Ask about your work…" input, with Add file and Add scope controls underneath. Add scope is an explicit picker from already-loaded Today data (`buildAthenaScopeOptions`, up to 12 options: jobs with owning project/customer ids, projects from tasks, estimates/invoices from record hrefs); no fetch added. Add file attaches name/type as a text note only — Athena cannot read file contents yet (AIE-022), bytes never leave the browser. Today-view only; Needs You / Today's Work views no longer carry an Athena section; `/athena` unchanged; the job workspace keeps its fixed job scope (no scope picker) but gains Add file in its compact composer. Retry replays the scope the failed request was submitted with, not the picker's current state. No model, provider, flag, or backend change.
- Same PR, Billy's follow-up: dark `--copper` was pale tan `#e8c99a` vs light `#b87333`. Dark `--copper` is now `#b87333`. Recomputed: primary pair 5.21:1 both themes; accent-foreground 12.15:1 on the new accent surface; focus ring clears 3:1 (4.95 / 4.55 / 3.35:1); small copper text on dark surfaces now at the AA threshold (4.55:1 card) — stated trade-off. Two stale contrast claims in comments corrected to operative pairs. Entry scene and brand `#C98460` untouched.
- Autonomy reconciliation: `NEW_WORK_REQUIRED` — open PRs #1245 (AIE-009, app modules + docs), #1243 (AIE-003/004 design spike), #1222 (invoice COs), #1148 (Figma draft) are disjoint; no implementation on main. Note: #1245 also touches `docs/CURRENT_STATE.md` and `docs/SESSION_HANDOFF.md` — rebase conflict possible, queue handles it.
- Staging acceptance owed after merge + promotion: Today in dark mode at 390px — composer below the greeting, copper reads as copper, scope picker and file attach work. Named follow-ups: (1) dedicated Athena photo for the avatar; (2) reading attached file contents (multimodal, AIE-022).

## Athena context delivery repaired — AIE-002 (2026-12-01)

- Branch `fix/athena-context-delivery` (PR to open): the Gemini adapter rendered only role, scope ids, and interaction metadata, so the seven assembled context providers were discarded at the provider boundary and the model received no substantive facts. The classifier only ever emitted `dispatch_overview` / `knowledge_lookup`, so the estimate, costbook, and memory providers could never activate live. The fix renders admitted sections after the minimal block (fixed order, provenance/freshness header, whole-or-skipped under the provider aggregate and context budgets, allowlist-based — no record/org/user ids, permission names, or request ids); the classifier emits estimate/costbook/memory intents where the question warrants them; the kernel threads the message through as the assembly query (in the provider cache key), so knowledge returns query-matched reference results and costbook searches by name/SKU instead of the first five materials. Tenant boundary: the assembler stamps every section with the requesting `orgId` and the adapter renders only sections whose stamp matches — foreign-tenant or unstamped sections never reach the model (failing-test-first regression test in `app/tests/athena-kernel.gemini-provider.test.ts`; both new tests failed on main before the fix). Model, token cap, and spend cap unchanged. Owner docs updated in the same PR (`docs/athena/README.md`, `docs/athena/07-context-engine/README.md`, `docs/athena/SECURITY_MODEL.md`, `docs/API_REFERENCE.md`, `docs/CURRENT_STATE.md`); `docs:check` PASS, `docs:test` 44/44.
- Autonomy reconciliation: `NEW_WORK_REQUIRED` — open PRs #1236 (costbook reference fallback, complementary layer), #1239 (proposal PDF), #1225 (draft code Q&A), #1222 (blocked invoice COs), #1148 (founder hold) are disjoint; no implementation on main.
- Staging acceptance owed after merge + promotion: a staging chat call with a costbook query returning an answer citing the material used. Next in the AIE queue after this: AIE-003 (evidence contracts) per `docs/athena/roadmap/aiq-intelligence.md`.

## ABC shared-catalog Phase 2 — full import succeeded (2026-12-01)

- Run 46555597915 (head `a65485b7`) completed 2026-12-01 00:21 EST, conclusion success: provider total 258,494 items / 259 pages; 258,491 items seen (drift 3, within the documented provider drift Billy accepted 2026-11-30); resume-to-completion finished run `8e91cb0c-a5b4-41a7-a1c3-ebfcd430ce9b`; second identical run 0 adds / 0 updates. Phase 2 acceptance (full import + second-run 0/0) is met.
- The 00:40Z provider-denial diagnosis is superseded — the denial was transient (re-probe 46555344176 succeeded in ~62 s; this run completed with no 401). Posted to #735 as issuecomment-7302094306.
- Evidence record: `docs/architecture/ABC_PHASE2_FULL_IMPORT_EVIDENCE.md`. Phase 3 stays gated on Billy placing ABC sandbox credentials in the `staging` GitHub environment + Supabase headroom numbers on #735.
- Autonomy reconciliation: `NEW_WORK_REQUIRED` — open PRs #1148 (Figma docs draft, founder hold) and #1209 (Athena docs follow-up) are disjoint; live Codex lanes (ENG-13 workflow, PR-6 proof-gate fix) touch neither the evidence log nor this record; no existing branch implements a Phase 2 evidence record.

## Customer portal proposal signature display (DES-10-F7, 2026-11-30)

- Branch `feat/f7-portal-signature-image` starts from `d3d62444`. The accepted proposal view displays the recorded signature beside the existing acceptance line. Legacy accepted proposals without a signature still show the text alone.
- Portal render tests cover both variants. The existing proposal and contract link contract remains covered by the project-portal test. Review and merge follow the regular PR queue.

## Estimate builder — 2026-11-30: ATHENA UNDERSTOOD summary renders in the builder Scope stage

- Billy's word 2026-11-30 ~22:09 EST (tap "Put it in the builder Scope stage too"): the "Athena understood" parsed-scope summary renders in the builder Scope stage as well as the assist route. `ScopeInterpretationSummary` in `builder.tsx` reads the same `GET /api/v1/estimates/:id/ai-estimator/interpretation` endpoint client-side through the proxy (`getSavedScopeInterpretation` in `web/src/lib/estimate-scope-interpretation.ts`), keyed on the trimmed persisted scope and failure-tolerant — a failed read shows a nonblocking "Athena summary could not load" notice with retry (the clarification section's pattern), never a blocking error. The section is suppressed while the scope is dirty, and renders only when the response's `scopeOfWork` matches the persisted scope, so a refetch can never show another scope's parse (CodeRabbit #1203). It sits alongside the F1 clarification summary and shows the parsed scope in the Figma one-line style (quantities from the parser's own source text, materials, detected trade + confidence, site constraints, missing information). No new endpoint, no migration, no LLM call; the interpretation never feeds suggestions or apply. Contract coverage in `estimate-scope-interpretation-contract.test.ts`. Staging acceptance + four-width checks owed after merge + promotion (DES-4).
- Autonomy reconciliation: `NEW_WORK_REQUIRED` — sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold); no remote branch or live lane for this work; no implementation on main (zero interpretation matches in `builder.tsx`).

## Governance — 2026-11-30: S048 beta-tester record corrected (Billy is the Dec 1 tester)

- Tester change (founder's word 2026-11-28 ~20:01 EST, tap "Just me instead of Mike"): Billy is the Dec 1 beta tester himself in a fresh isolated contractor account (email recorded privately by the founder), separate from his hello@ owner account — not Mike Lockler. Mike's onboarding is deferred, not cancelled; he is first in line for the outside-contractor proof (Gate B), which stays open until a real outsider onboards. The repo record still named Mike as the tester (backlog §S048, S048 plan, all five ops docs, Bible, Command Center); this governance-only PR corrects it before the Dec 1 execution. No code change; S048 stays IN_REVIEW; no dates, procedures, or acceptance state changed. Historical Nov 26/27 decision records are preserved as written, with dated 2026-11-30 updates appended where they name Mike as the tester.
- Autonomy reconciliation: the helper returned `NO_ACTION_REQUIRED` (it matched the S048 implementation history #1172/#1173/#1174 as the work being done); overridden with evidence — the tester-change decision (2026-11-28 ~20:01 EST) postdates all of those PRs and live `main` still named Mike Lockler as the tester. Classification: `NEW_WORK_REQUIRED`. Live overlap rechecked 2026-11-30: sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold); no S048 tester-update branch or live lane.
- Source of truth: the S048 beta acceptance sheet (`~/workspace/goals/tradeos-founder-dogfooding-first-beta-launch/files/s048-beta-acceptance-sheet.md`), already rewritten for Billy-as-tester.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ec93cac1534ac4950af4336a590b9a9e9f5083a06bb31be6241ba77f4f094fc2 -->

- Post-merge: [PR #1201 follow-up risks](operations/PR_1201_FOLLOW_UP_RISKS.md) track residual disclosure in PR artifacts, isolated account verification, and the separate evidence needed for S048 execution and Gate B.

## Sprint implementation — 2026-11-30: S072 implemented and merged (PR #1186); S072 DONE

<!-- /coderabbit-ai-generated:v1 -->

- Base: main `54f2f7aa` (governance PR #1185). S072 was `READY` (sole READY; S071 DONE 2026-11-28). Implementation in branch `feat/s072-schema-drift-readiness-gate`; PR #1186 merged 2026-11-30T09:46:50Z as squash `8de6b7e6` (head `71ed200b`, base main `54f2f7aa`); 37/37 exact-head checks green, 0 unresolved threads, CodeRabbit review dismissed after repair. S072 is `DONE` (merge evidence recorded in the backlog by follow-up governance PR).
- What was built: `/ready` now probes the 34-pair frontend-critical contract (`FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` in `app/backend/health.ts`, exported; the 13 retained + 21 Tier-1 additions), with the derivation record in `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md` and `scripts/validate-s072-schema-contract.mjs` keeping record and code in lockstep; additive `checks.schema.checkedColumns` (34); probe unchanged (one transaction, 5 s statement timeout, 5 s race). Build-time manifest `app/prisma/migration-manifest.json` (92 tracked folders) generated by `scripts/generate-s072-migration-manifest.mjs`, freshness-checked in CI (`npm run s072:manifest:check`, wired into `npm run pr:test`). Shared manifest-vs-ledger comparison `scripts/compare-migration-ledger.mjs` (per-migration fail-closed: pending, applied-untracked, unfinished, duplicate-applied fail; historical rolled-back row with a later applied row does not; diagnostics are names + counts only). Staging orchestrator preflight and staging deploy ledger step generalized onto it (preflight-static now verifies the committed manifest; `migration_count` output removed). Production promotion path (`deploy-migrations.yml`) gains a pre-deploy gate (pre-deploy mode: pending allowed and reported as the work list — a strict pre-step would fail every deploy) plus a strict post-deploy verification, closing the plan's recorded production-coverage limit for the deployment path. One-time `reconcile-production-migration.yml` unchanged (out of scope).
- Count corrections (verified against code): the `/ready` list held **13 pairs, not 15**, and the migration inventory is **92 folders, not 93** (93 entries including `migration_lock.toml`). Corrected in the plan, the backlog readiness contract, and the derivation record; the historical readiness narratives still say "15"/"93" as written at the time.
- Evidence: `app/tests/health.test.ts` 12/12; script tests 14/14 manifest, 4/4 contract validator, 5/5 workflow behavior; disposable-PostgreSQL integration `app/tests/s072.readiness.integration.ts` 5/5 — subset DB (prefix through `20260811150000_restrict_costbook_equipment_writes`) reports `not_ready` with the 31 missing columns listed, ledger comparison lists every pending migration by name, rolled-back recovery accepted, applied-untracked/unfinished fail closed, fully applied DB reports `ready` through the runtime role. Rehearsed locally against PostgreSQL 16 provisioned by the real `deploy-migrations.sh` path (92/92 applied); the suite fails closed outside the disposable local tradeos_test database. S071 contract tests pass unchanged.
- Bounds kept: no migration applied/rolled back/reordered; no runtime-role ledger access widened; no new deployment pipeline, hosting change, or trust boundary; no new secret handling (reuses the existing privileged `DATABASE_ADMIN_URL` path); no new role/permission, auth/RBAC/RLS policy, schema/migration, or production data change. The S051 matrix has no expense journey (expense pairs are route-justified in the derivation record); extending the matrix is follow-up. The contract list is deliberately not exhaustive (bare Prisma reads); the durable follow-up is explicit selects (the `#1093` queue pattern).
- Review repair on PR #1186 (CodeRabbit 1 Major + 1 Minor, both verified against current code): (1) TLS — `readLedgerRows` stripped the whole query string from `DATABASE_ADMIN_URL`, dropping `sslmode`; now removes only the Prisma `schema` key and forces `sslmode=require` + `PGSSLMODE=require`, scoped to Supabase-managed hosts (commit `ff1a5df6`). (2) Absent ledger — a target with no `public._prisma_migrations` relation is now an empty ledger (the deploy step creates it); strict mode still fails closed, connection/permission failures still throw. The unconditional `require` first broke CI (all 4 `ledgerCli` tests failed against the SSL-off disposable DB) while passing locally only because the local install had SSL on; scoping the forcing to Supabase hosts fixed it (commit `71ed200b`), proven 5/5 against a real SSL-off cluster (port 55433, 92/92 migrations via `deploy-migrations.sh`).
- Still owed after merge + staging promotion: live staging `/ready` with a matching manifest reporting `ready`. The negative case is proven by the disposable rehearsal, not by mutating staging.
- S048 stays `IN_REVIEW` (Dec 1 execution + founder-only confirmations owed); S046 stays PLANNED (S039/S045 BLOCKED); S050 stays PLANNED (depends on S048, IN_REVIEW).

## Sprint runner — 2026-11-29: S072 readiness repair (governance-only PR); implementation next

- Main `a7fd847f` (unchanged since the #1184 merge). S072 is `READY` (sole READY; S071 DONE 2026-11-28) but its record was incomplete: PR #1184 flipped the status without a plan, readiness contract, Bible section, or Command Center section, and left the backlog "Next Eligible Sprint" tail stating S072 is `PLANNED` and S071 is `IN_REVIEW`. Per protocol rule 3, implementation stops until the record is repaired — this governance-only PR is the repair, not the implementation.
- What the repair adds: `docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md` (readiness reconciliation, contract, bounds, founder-decision boundary, required validation); the S072 backlog entry gains the readiness contract; the Bible and Command Center gain S072 readiness records; the stale backlog tail now reads S072 `READY` / S071 `DONE`.
- Key design finding grounding the plan: the runtime role cannot read `public._prisma_migrations` by design (`app/tests/rls.integration.ts` proves the `SELECT` is rejected; `databaseSecurityHardening` records the revoke), so the migration-head check cannot be a `/ready` runtime query — the plan puts the manifest-vs-ledger comparison at deployment/promotion time through the existing privileged ledger path (staging orchestrator / `deploy-staging-migrations.yml` precedent). The runtime side generalizes the hardcoded 15-pair schema list into the frontend-critical contract derived from the S051 connection matrix, inside the existing 5 s probe budget. No migration applied/rolled back/reordered (S046 owns the runbook); no runtime-role access widened; no secret handled.
- Review repair (Codex P2 x2, CodeRabbit 4 items; all verified against current code): the staging orchestrator ALREADY compares ledger vs inventory (count + unfinished + exact name-set match) — the plan no longer claims no check exists; it generalizes that step into a shared manifest comparison and adds the production-path pre-step (production workflows perform no such comparison today; until the step exists, production coverage is the `/ready` signal only). The rolled-back rule is now per migration, not per ledger row (a historical rolled-back row with a later applied row does not fail — orchestrator error text + `staging-job-handoff-migration.test.mjs`). Fail-safe is now defined honestly: workflow verdicts + the `/ready` signal; no platform mechanism holds Vercel alias traffic. The secret restriction is scoped to new S072 code/evidence/diagnostics; reusing the existing privileged path's governed authentication is permitted.
- Autonomy reconciliation: the helper returned `NO_ACTION_REQUIRED` (it matched PR #1184's status flip as the work being done); overridden with evidence — #1184 wrote no plan, contract, or Bible/ECC record and left the tail stale. Classification: `NEW_WORK_REQUIRED`. Live overlap rechecked 2026-11-29: sole open PR is draft #1148 (Figma token drift, disjoint scope, founder hold); no S072 remote branch or live lane.
- S072 implementation follows in a separate branch after this PR merges. S048 stays `IN_REVIEW` (Dec 1 execution + founder-only confirmations owed); S046 stays PLANNED (S039/S045 BLOCKED); S050 stays PLANNED (depends on S048, IN_REVIEW).

## Sprint runner — 2026-11-28: S048 implemented (docs/operations); IN_REVIEW, Dec 1 execution owed

- Main `355f0ff3` (Fluid PR-5 #1171 merged 2026-11-28 ~02:08 EST). S048 is `IN_REVIEW`; S072 is READY (S071 DONE 2026-11-28); next eligible sprint S072. Implementation PR #1172 merged 2026-11-28 03:28:31 EST as squash `aabe94af` (head `477f4f88`); merge evidence recorded in the backlog by follow-up governance PR.
- S048 implementation: documentation/operations only, no code change, branch `feat/s048-beta-tenant-onboarding`. Built the five acceptance artifacts in `docs/operations/`: `S048_BETA_ONBOARDING_CHECKLIST.md` (18 ordered steps, owner + completion evidence per step; existing surfaces traced — 7-day team-invite tokens, `POST /signup` bootstrap, rate-limited password reset, secret-gated `POST /organizations` provisioning, private file access, synthetic-only journey export, 2026-11-13 disposable restore rehearsal); `S048_BETA_SUPPORT_PATH.md` (founder is support owner; hello@404tradeos.com / 812-562-8504; routine triage every business day, no faster SLA confirmed; critical = stop invitations + contact founder at once); `S048_BETA_FEEDBACK_CAPTURE.md` (governed GitHub issue queue, business-day triage, 7-day no-critical-incident expansion window); `S048_BETA_ROLLBACK_PLAN.md` (production-SHA rollback target, triggers, stop-invitations/export/suspend/revoke procedure, no bulk delete, no code rollback across incompatible schema); `S048_BETA_ONBOARDING_EXECUTION_RECORD.md` (named beta, target deployment, founder confirmations, Dec 1 execution steps).
- Review findings on PR #1172 (Codex P1/P2, CodeRabbit 2 Major + 1 Minor; 5 unresolved threads) were verified against current code and repaired on the head: production provisioning is now gated on the founder's GO/CONDITIONAL GO for the exact release (checklist step 10; runbook HOLD until then, per the plan's "staging/synthetic fixtures only" bound); step 6 now requires the `rc-smoke.yml` + `beta-evidence.yml` `mode: full` dispatches with run URLs (exact-head CI runs neither suite — both workflows are `workflow_dispatch`-only); a Supabase Auth identity + password-reset credential step precedes provisioning (`POST /organizations` accepts only `authSubject` + email, stores no password, duplicate → 409; local sign-in rejects null `passwordHash`; reset confirm sets it and revokes refresh tokens); the rollback plan names the verified suspension action (`PATCH /organizations/:id/members/:membershipId` `{"status": "disabled"}`, audited — blocks login, which requires an `active` membership, and refresh, which requires the membership `active`; issued access JWTs remain valid up to the 1-hour default TTL).
- Live deployment evidence verified 2026-11-28 ~03:02 EST: production API serves `355f0ff3` (= current `main`), `/ready` green, DB project `kssaceuetdjwfqnbzhly`, schema ok; staging serves `e99b0c89` (environment `preview`) — correcting the earlier "staging still serves `6b1bc94f`" note.
- Full acceptance still owed: the Dec 1 onboarding execution and the founder-only confirmations (contractor business name + contact email, consent/limitations/data-policy confirmation, support-contact confirmation, retention/deletion policy, rollback-target approval). Those are missing information only the founder has; recorded as PENDING in the execution record, not invented. No second tenant, no launch approval (S050 owns it), no release-certification claim.
- Autonomy reconciliation: the helper's `NO_ACTION_REQUIRED` (matching promotion PR #1160) was overridden with evidence — #1160 was governance-only promotion, none of the five artifacts existed on `main`. Classification: `NEW_WORK_REQUIRED`. Live overlap rechecked 2026-11-28: sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold); no S048 remote branch or live lane.
- S046 stays PLANNED (S039/S045 BLOCKED); S072 is READY (S071 DONE 2026-11-28 — positive evidence run 46212824726 + negative 6/6); S050 stays PLANNED (depends on S048, IN_REVIEW, not DONE).
- S071 live evidence PASSED 2026-11-28 (positive run 46212824726 + negative 6/6 on 2026-11-25 (T1–T6), plus T7 positive check); S071 DONE, S072 READY.

## Needs You filter reset

The approved Needs You handoff identified a filtered-empty reset missing from main at `f47b3270`. The branch `feat/figma-to-code-completion` adds **All actions** recovery on the existing attention route. The action only resets local controls and restores focus. It does not change source loading or access. Staging acceptance and the in-place Figma sample correction remain pending. See [current state](CURRENT_STATE.md#needs-you-filtered-empty-recovery).

## Sprint implementation — 2026-11-25: S071 merged (PR #1096); S048 promotion blocked

- S071 — Deployment identity and data-plane proof — implementation merged as PR #1096 (squash `f1cf85f0`, head `8a8fd229`, base main `0ad368b6`, merged 2026-11-25T06:39:25Z); the implementation branch was deleted after merge. Follow-up docs PRs #1099 (`820985dd`, post-merge follow-up risks) and #1100 (`d3054357`, merge validation) are also merged.
- Built: `/health` now reports `environment` from `VERCEL_ENV` (`resolveRuntimeEnvironment`, exact-match only, omitted when unrecognized); the web staging-runtime-identity endpoint now reports `environment: "preview"` in its 200 body; canonical contract `app/scripts/beta-evidence/lib/deployment-identity-contract.mjs` (`verifyDeploymentIdentity`, `collectRuntimeIdentity`, `verifyIdentityUnchanged`) verifying commit, environment, backend host, and non-secret data-plane identifier from the deployment, fail-closed, production refused, no secret or env inventory fetched. The S059/S068/S069 identity gate and the staging orchestrator correlation now verify through the contract; the s027 env-inventory script is untouched.
- Tests: contract test 33/33, correlation test updated with environment cases, health + web identity tests extended; new contract test wired into `npm run pr:test`.
- S071 is `IN_REVIEW` on merge; full acceptance still owed: live non-production evidence against a real preview/staging deployment plus a negative mismatched-SHA run, after merge + staging promotion (the new gate requires deployments built from this PR onward). Blocked on staging promotion: re-promotion 11 reached staging `e99b0c89` git-side, but Vercel created no deployments for it (parent-owned; staging still serves `6b1bc94f`).
- No secret handling, no production deployment or data-plane acceptance, no new pipeline/hosting/trust boundary.
- Readiness-promotion check for the next PLANNED sprint with satisfied dependencies, S048 (Beta tenant onboarding; S047 DONE): dependencies satisfied, overlap clear (only open PRs are lane-owned drafts #1090/#1091, disjoint scope; no S048 branch or lane), but promotion BLOCKED — the founder decision ("select beta tenants and rollout date") is unresolved, and the protocol stop condition bars promoting a sprint whose founder-decision field is YES while the decision is unresolved. S048 stays PLANNED until Billy decides. S046 stays PLANNED (dependencies S039/S045 both BLOCKED on production/live-deployment access); S072 stays PLANNED (depends on S071, IN_REVIEW, not DONE).

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:eb38a022e4f4b66fb77308c4cc3468f84b2040ef6e6098106598648e9b388cc8 -->

## Assembly Catalog recipe versions and reviewed upgrades — issue #518

[PR #1091](https://github.com/404TradeOS-LLC/TradeOS/pull/1091) merged as
`05e49a517e8e6f62660a162e107ff6147cbd7ffb`. Staging verification is still
owed after promotion. Billy owns the staging handoff: verify migration, API,
and web rollout in that order, then run the current and stale version install
checks. See the [Assembly Catalog follow-up risks](architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md#post-merge-follow-up-risks-pr-1091)
for the cutover, estimator reconciliation, version history, and browser checks.
Issue #518 remains the tracker for the remaining product scope.

<!-- /coderabbit-ai-generated:v1 -->

## Sprint implementation — 2026-11-24: S069 implemented (merged)

- Implementation merged as PR #1073 (squash `eb3c2f9e`); S069 is `IN_REVIEW` with full acceptance still owed (browser-evidence workflow dispatch + run record in a follow-up PR).
- Base: `main` at `efcaa8f2` (rebased from `a4144ff0` after CodeQL warning fixes #1070–#1072 merged). Branch `feat/s069-closeout-warranty-workspace`.
- Built: three new models with forced RLS (`PunchItem`, `ProjectCloseout`, `WarrantyRecord`, migration `20261124120000_add_closeout_warranty_workspace`); closeout service/controller/routes at `/api/v1/closeout` (`crm.read`/`crm.write`; manager-only ready/verify/handoff; manager-or-assigned-technician punch resolve); project-workspace Closeout tab; read-only portal handoff (closeout in `CustomerPortalService.getProject` + portal document route); closeout document served as HTML (no HTML→PDF converter in the pipeline).
- Tests: focused service/controller tests; live-PostgreSQL RLS integration coverage (`app/tests/rls.integration.ts`, same-org allowed / cross-org denied / assigned-technician carve-out); snapshot-stability integration test (`app/tests/s069.closeout.integration.ts` — contract/proposal/invoice byte-stable after closeout); S073 matrix extended for the three tables (validator green); S069 browser-evidence workflow + capture script + contract test (19/19).
- Defect caught by the RLS test before merge: the deployed `current_app_can_write()` helper includes technician, so a technician INSERT into `punch_items` succeeded at the live boundary — all 12 S069 policy predicates now spell out the manager roles explicitly. The widened global helper is a pre-existing system-wide condition left as-is (S069 immune, other tables not — owner decision).
- No warranty-promise language, no new financial model, no new role/permission, no production change. Known limitations: a project with no contract at all cannot reach `ready` (signed contract + final invoice required); the document is HTML, not PDF.
- Browser evidence: S069 workflow + capture script + contract test written; PENDING DISPATCH from `main` after merge.
- S069 is `IN_REVIEW` on merge; full acceptance still owed (browser-evidence workflow dispatch + run record in a follow-up PR).

## Sprint implementation — 2026-11-24: S068 implemented (merged)

- Implementation merged as PR #1067 (squash `1388baae`); S068 is `IN_REVIEW` with full acceptance still owed (browser-evidence workflow dispatch + run record in a follow-up PR).
- GAP-1 fixed: attributable `change_order.approved` / `change_order.rejected` activity events. GAP-2 BLOCKED by design (customer portal approve/reject, ADR-010). GAP-3 finding: no downstream roll-up of approved change orders — founder decision.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4d727bf5f30fcc7f5f8d76cb008446b91f0e7a28d0a3b7c6601176a3f49d8e35 -->

## Estimate Scope clarification — DES-10-F1

[PR #1090](https://github.com/404TradeOS-LLC/TradeOS/pull/1090) merged in `69a9d0ac`; staging acceptance remains pending. The next step is to verify the approved candidate's API and web identities and migration ledger, then run the [DES-10-F1 follow-up checks](CURRENT_STATE.md#estimate-scope-clarification--des-10-f1-merged-staging-acceptance-pending).

<!-- /coderabbit-ai-generated:v1 -->

## AIQ-03 reviewed code and permit references

This slice routes explicit Athena code and permit questions to the existing
reviewed Costbook registry through the permission-gated action transaction.
The PostgreSQL fixture exercises authenticated chat and a county citation
absent from the static pilot. Staging evidence and the separate project-level
jurisdiction determination remain pending. Keep publisher ingestion under the
existing source review process and use [#759](https://github.com/404TradeOS-LLC/TradeOS/issues/759)
for the authenticated nonproduction acceptance dependency.

## Next Eligible Sprint

Sprint ID: NONE
Eligibility: no sprint is `READY`. S072 is `DONE` (implementation merged as PR #1186, squash `8de6b7e6`, 2026-11-30). S048 is `IN_REVIEW` (implementation merged; full acceptance still owed — Dec 1 onboarding execution + founder-only confirmations). Nearest promotion candidates, all with unmet dependencies: S074 depends on S059 (`IN_REVIEW`); S076 depends on S060 (`PLANNED`) and S071 (`DONE`); S081 depends on S053 (`IN_REVIEW`) and S058 (`PLANNED`).
Dependencies: S074 depends on S059 (IN_REVIEW). S076 depends on S060 (PLANNED). S081 depends on S053 (IN_REVIEW) and S058 (PLANNED).
Overlap check: Live open PRs rechecked 2026-11-30 (main `8de6b7e6`): sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold).
Startup prompt: No sprint is READY. The next sprint-runner action is the readiness-promotion check for the next PLANNED sprint once its dependencies are DONE, or the Dec 1 S048 onboarding execution (founder-owned confirmations first).

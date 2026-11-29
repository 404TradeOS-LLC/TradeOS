---
status: current
owner: platform
last_verified: 2026-11-28
source_of_truth: true
related_docs:
  - docs/TRADEOS_BIBLE.md
  - docs/ENGINEERING_COMMAND_CENTER.md
  - docs/CURRENT_STATE.md
  - docs/SPRINT_BACKLOG.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/agent-prompts/NEXT_SPRINT_PROTOCOL.md
---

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

## Next Eligible Sprint

Sprint ID: S072
Eligibility: S072 is `READY` — sole dependency S071 is `DONE` (implementation merged as PR #1096, `f1cf85f0`, 2026-11-25; positive live evidence run 46212824726 passed 2026-11-28; negative fail-closed evidence 6/6 passed 2026-11-25 (T1–T6), plus the T7 positive unchanged check). S048 is `IN_REVIEW` (implementation merged; full acceptance still owed — Dec 1 onboarding execution + founder-only confirmations).
Dependencies: S072 depends on S071 (DONE). S048 depends on S047 (DONE). S071 depends on S051 (DONE).
Overlap check: Live open PRs rechecked 2026-11-28 (main `0d026822`): sole open PR is draft #1148 (Figma token/component drift audit, disjoint scope, founder hold). No competing S072 lane exists; no S072 remote branch.
Startup prompt: S072 is READY. The next sprint-runner action is S072 implementation, or the Dec 1 S048 onboarding execution (founder-owned confirmations first).

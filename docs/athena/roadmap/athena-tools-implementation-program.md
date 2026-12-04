# Athena Tools Implementation Program

**Status:** Program plan — Phase 0 complete, Phase 1 design lanes running.
**Baseline:** main `42f9adb6` (Dec 4, 2026).
**Authority:** Founder (Billy), Dec 4, 2026 — implement all discussed Athena tools in parallel, without lanes stepping on each other.
**Coordinator:** Forge. Working plan (internal): `~/workspace/goals/tradeos-founder-dogfooding-first-beta-launch/hidden_files/athena-tools-program-plan.md`.

## 1. Where Athena stands

Athena has 22 deterministic tools in `app/modules/athena-tools/`: costbook 4, dispatcher 5, estimator 5, field 4, office 4. Each tool is a bounded function with a Zod schema, a fixed risk level, and structured output the kernel verifies before anything reaches a draft. The model call (Gemini `gemini-3.5-flash-lite`) never prices and never acts directly; tools do the work, the Truth Protocol judges the evidence.

This program adds six tool families. Every family goes design-first (design doc, draft PR, queue merges it), then implementation (draft PR, queue merges it). No family skips design.

## 2. Flags state — and the founder decision it creates

Verified Dec 4, 2026 (`vercel env ls` + staging redeploy):

- **Staging:** `ATHENA_ACTION_ENGINE_ENABLED=true`, `ATHENA_OBSERVABILITY_ENABLED=true` (Preview/staging branch, redeployed, `/health` + `/ready` green). Still owed: an authenticated staging probe of the observability endpoint + an action span (no staging sign-in was available to the lane).
- **Production:** both flags were ALREADY true since ~Nov 25 — the action engine is ARMED in production, not dormant. It arms 22 real tools, 10 mutating (create/update draft estimates incl. stated-total, schedule job, assign technician, optimize day, create follow-up task, update job status, add note, create recommendation), all risk `low`, so the approval path never engages — no human confirmation step for owner/admin. No tool sends email/messages, deletes data, or touches invoices beyond a read-only preview. Gates that DO apply: A4 role permissions (technicians hold only `notes.write` among mutating), security risk engine, decision identity binding, Zod validation, idempotency (in-memory only), rollback on failure.
- **Founder decision DECIDED Dec 4 ~06:30 EST (Billy's tap): KEEP ARMED in production (Branch A).** No rollback. Action-tool implementation lanes may verify against production behavior (staging verification still required per lane rules — §11). Production stays armed, so lanes design action tools knowing the engine is live in production.
- **Approval-gap follow-up (OPEN ITEM):** as long as every tool stays low-risk, the approval machinery can never engage — no human confirmation step exists for any currently registered tool. Any future medium/high-risk tool needs review BEFORE registration. The coordinator enforces this at design review: a design proposing a medium/high-risk tool must flag it explicitly, and registration of such a tool requires founder review.

## 3. Family A — Web search (2 tools, read-only)

| Tool | Purpose |
|---|---|
| `tradeos.athena.tools.web.search` | Search the web for a catalog gap; planner-built query, 1 search/request |
| `tradeos.athena.tools.web.fetch` | Fetch + extract a search-result URL; max 3 fetches/request |

- **Design:** draft PR #1282 (`docs/athena/roadmap/athena-web-search-deterministic-tools-design.md`, head `e25f07e4`). NOT merged.
- **Implementation gate:** starts ONLY after #1282 merges. Then: search vendor + API key (founder-gated secret), trusted-source allowlist (founder decision — empty until named, every search returns `blocked`), `ATHENA_DAILY_WEB_SEARCH_SPEND_USD` budget (proposed $0.50/org/day).
- **Lane boundary:** `app/modules/athena-tools/web/` (new directory). Gemini grounding is OUT; the kernel keeps control of evidence.

## 4. Family B — Takeoff + construction calculators (7 tools, read-only)

| Tool | Purpose |
|---|---|
| takeoff | Dimensions + material + waste factor → quantities |
| unit-converter | Unit-of-measure conversion |
| board-feet | Lumber board-feet calc |
| concrete-volume | Concrete volume calc |
| drywall-sheets | Drywall sheet count (round up) |
| paint-coverage | Paint quantity from area + coats |
| roofing-squares | Roofing squares from area |

- **Design:** DONE — draft PR #1284 (https://github.com/404TradeOS-LLC/TradeOS/pull/1284), branch `feat/athena-takeoff-calculators-design`, head `832af3ef` (verified live Dec 4 ~06:33 EST: draft, mergeable, CI 5 pass / 15 pending / 0 failures). Seven narrow tools in a new `calculator` area (takeoff, convert-units, board-feet, concrete-volume, drywall-sheets, paint-coverage, roofing-squares); shared arithmetic in `app/modules/estimate-engine/calculations.ts`; new `calculated` evidence kind + `quantity` fact kind; 33 pinned eval fixtures. Design already records the decided armed-engine posture.
- **Implementation gate:** starts ONLY after #1284 merges. Data dependencies: none new (pure math + catalog quantities); reuses `app/modules/estimate-engine/formulas.ts` (shared — coordinator-owned, §9).
- **Lane boundary:** `app/modules/athena-tools/calculator/` (new directory, per design #1284).

## 5. Family C — Scheduling (3 tools, state-changing)

| Tool | Purpose | Requirement source |
|---|---|---|
| org-wide site-visit scheduler | Schedule site visits across the org | Beta fix-list item 15 (open feature gap) |
| crew-group assignment | Assign work to crew groups | Beta fix-list item 16 (open feature gap) |
| reschedule action | Move a scheduled job (pairs with existing `weatherImpact` tool) | Dispatcher gap |

- **Design:** MISSING — Phase 1 design lane dispatched by this program.
- **Implementation gate:** starts ONLY after its design merges. Data dependencies: existing dispatcher tools (`scheduleJob`, `assignTechnician`, `optimizeDay`), `team_time_*` tables; crew groups may need a data-model decision (recorded in the design).
- **Lane boundary:** `app/modules/athena-tools/scheduling/` (new directory). All three are action tools: authorization design required. Staging verification is required; production verification is permitted (production stays armed — §2).

## 6. Family D — Documents (3 tools)

| Tool | Purpose | Kind |
|---|---|---|
| code/regulation lookup | Look up Indiana codes / OSHA / regulations | Read-only |
| scope-to-task-list builder | Turn a scope into field tasks | Read-only draft output, or state-changing if it writes tasks — design decides |
| change-order creator with pricing | Create a priced change order | State-changing |

- **Design:** MISSING — Phase 1 design lane dispatched by this program.
- **Implementation gate:** starts ONLY after its design merges. Data dependencies: **#1280 merged** (AIE-011 document search service + RLS — code lookup sits on top of it); **#1222 billing ledger** (`changeOrderPreviewCharge`, `app/domain/changeOrderBilling.ts`) for change-order pricing.
- **Lane boundary:** `app/modules/athena-tools/documents/` (new directory).

## 7. Family E — Field (4 tools, state-changing)

| Tool | Purpose |
|---|---|
| photo-intake to scope items | Turn job photos into scope items |
| expense/receipt logging | Log an expense / receipt against a job |
| time logging | Log field time (sits on `team_time_*`) |
| materials-used logging | Log materials used against the estimate |

- **Design:** MISSING — Phase 1 design lane dispatched by this program.
- **Implementation gate:** starts ONLY after its design merges. Data dependencies: `team_time_*` tables, estimate lines.
- **Open question (do not assume):** photo intake may need a vision/design decision — Gemini vision, deterministic image processing, or something else. The design lane must record the options and the decision needed; it must NOT assume a vision capability exists. If vision is required, that is a separate founder decision.
- **Lane boundary:** `app/modules/athena-tools/field-logging/` (new directory — NOT `field/`, which already holds the 4 existing field tools).

## 8. Family F — Office / business (4 tools)

| Tool | Purpose | Kind |
|---|---|---|
| customer message/email draft from job state | Draft a customer message from job state | Draft output only — NEVER sends (no tool sends email/messages; sending stays human-gated) |
| overdue-invoice follow-up draft | Draft a follow-up for an overdue invoice | Draft output only |
| job profitability report | Actuals vs estimate for a job | Read-only |
| lead intake from a message | Create a lead/customer from an inbound message | State-changing (creates records) |

- **Design:** DONE — draft PR #1285 (https://github.com/404TradeOS-LLC/TradeOS/pull/1285), branch `feat/athena-office-design`, head `2e97c226` (verified live Dec 4 ~06:37 EST: draft, mergeable, CI 4 pass / 16 pending / 0 failures). Key decisions: non-send boundary is structural (draft tools depend only on read-only service methods; results carry `draftOnly: true` / `sendable: false`); drafts are RETURNED, not persisted (no table/migration in v1); profitability report SHIPS WITH PARTIAL ACTUALS (time + expenses now, materials actuals expenses-only until Family E lands; margin labelled `isUpperBound: true`, unknowns `null` never zero); lead-intake dedup (normalized phone/email match → `duplicate_customer`, create nothing; conflicting match → `duplicate_conflict`, refuse; name-only match → create with warning); all four tools `risk: "low"` — approval gap preserved, not closed.
- **Implementation gate:** starts ONLY after #1285 merges. Data dependencies: invoice data, job actuals (`team_time_*` + materials-used logging from Family E — profitability ships with partial actuals per the design).
- **Lane boundary:** `app/modules/athena-tools/office-business/` (new directory, per design #1285 — corrects the plan's copy error, which named `office/` twice).

## 9. Shared files — coordinator-owned

No lane touches these except with the coordinator's explicit say-so, one lane at a time, with the coordinator verifying the result before the next lane touches the same file:

- The tool registry index (however the 22 tools are registered — lane briefs must locate and name it)
- `app/modules/athena-kernel/truthprotocol.ts`
- The eval harness (`app/modules/athena-eval/*`)
- `app/modules/estimate-engine/formulas.ts`

If two families both need a shared-file change, the coordinator sequences them: lane 1 lands the change, coordinator verifies, then lane 2 builds on it. Never two lanes editing the same shared file concurrently.

## 10. Collision rules

1. Separate worktree + branch per lane, always. Never two lanes in one worktree.
2. Explicit refspecs on push (`git push origin <local-branch>:<remote-branch>`); verify the remote head with `git ls-remote` + `gh pr view --json headRefOid` after every push.
3. Never chain a push after a piped git command (rebase-then-push must be separate steps with explicit exit-code checks).
4. Never merge a lane's own work; never arm auto-merge. Merges go through the hourly PR queue only.
5. A lane reported "timed out" may still be ALIVE — check `subagent.list` + live processes in its worktree before dispatching any recovery, and every recovery brief carries an explicit stand-down instruction if the original lane is active.
6. If main moves during a lane, the lane rebases (rebase, never merge commits) and re-runs its validation.
7. Before creating any branch, complete the repo AGENTS.md autonomy reconciliation and record it in the PR body.
8. No production touches by any lane. Staging verification only. No secrets created/rotated/revealed.

## 11. Phases, gates, and tracker

- **Phase 0 — Plan (this document).** Done when this doc's PR exists and the 4 Phase 1 lanes are dispatched.
- **Phase 1 — Design lanes (parallel, running).** One lane per family with no design yet: Scheduling (C), Documents (D), Field (E), Office/business (F). Design doc only, no implementation. Draft PR, 11 exact `##` sections, `docs:check`, never merge own, never arm auto-merge, queue owns merges.
- **Phase 2 — Implementation lanes (gated).** One lane per family, starts ONLY after that family's design merges. Each owns a DISJOINT directory under `app/modules/athena-tools/` (§3–§8 lane boundaries) plus its own eval cases. Full validation matrix for its surface (backend tests + `athena:eval` + lint + build). Staging verification only (never production). Draft PR, 11 sections, queue owns merges.

| Lane | Family | Type | Branch | Status |
|---|---|---|---|---|
| Web-search design | A | Design | `feat/athena-web-search-design` | DONE — draft PR #1282 (e25f07e4), awaiting queue merge |
| Takeoff/calculators design | B | Design | `feat/athena-takeoff-calculators-design` | DONE — draft PR #1284 (832af3ef), awaiting queue merge |
| Scheduling design | C | Design | `feat/athena-scheduling-design` | Dispatched by this program |
| Documents design | D | Design | `feat/athena-documents-design` | Dispatched by this program |
| Field design | E | Design | `feat/athena-field-design` | Dispatched by this program |
| Office/business design | F | Design | `feat/athena-office-design` | DONE — draft PR #1285 (2e97c226), awaiting queue merge |
| Web-search implementation | A | Implement | — | GATED on #1282 merge |
| Takeoff/calculators implementation | B | Implement | — | GATED on design merge |
| Scheduling implementation | C | Implement | — | GATED on design merge |
| Documents implementation | D | Implement | — | GATED on #1280 merge + design merge |
| Field implementation | E | Implement | — | GATED on design merge |
| Office/business implementation | F | Implement | — | GATED on design merge |
| Send-path implementation (OUTSIDE program) | — | Implement #1278 design | `feat/send-path-implementation` | RUNNING in parallel — owns the gate refactor; Family A implementation sequences AFTER it (see below) |
| Staging promotion (decision 12-A) | — | Promote main `42f9adb6` to staging | (promotion lane) | IN PROGRESS — staging `e99b0c89` → `42f9adb6`, incl. pending migrations (two known unapplied + #1276's). See below. |

### Staging promotion — decision 12-A (IN PROGRESS)

Billy approved Dec 4 ~06:37 EST (decision 12-A): promote main `42f9adb6` to staging. A dedicated promotion lane is running (staging only). Staging verification baselines change once the promotion lands: every lane must re-verify staging SHA/health before trusting staging state, and no staging verification runs while the promotion lane is mid-run (beta-evidence concurrency group `tradeos-beta-evidence` — one run at a time). Implementation lanes still start only after their designs merge — the promotion does not change Phase 2 gates.

### Parallel workstream outside this program — send-path implementation

A send-path implementation lane runs outside this program (Billy: "continue engineering and design work getting TradeOS beta ready"), branch `feat/send-path-implementation`. It implements the MERGED #1278 design — unified `assertSendGate`, `buildSendClaimsForEstimate`, enforcement at send + `acceptOffline` + `resend` — in `app/modules/proposals/service.ts` + estimate send paths, and is instructed NOT to touch `app/modules/athena-tools/` or program design docs. It may touch truthprotocol-adjacent gate code. **Sequencing rule:** the program's Family A (web-search) implementation also touches the send-path gate (per design #1282: `reviewedGate` admits `web-reference`, verified snapshot freezes URL + fetched date + content hash). The two lanes must NOT edit the gate files concurrently — the send-path lane owns the gate refactor first; Family A implementation builds on the merged gate. If the send-path lane is still active when Family A implementation is ready to dispatch, HOLD Family A until the send-path PR merges, or scope Family A to avoid the gate files until then.

## 12. Open founder decisions

- **Approval-gap follow-up (OPEN):** as long as every tool stays low-risk the approval machinery can never engage, so any future medium/high-risk tool needs review before registration. Coordinator enforces at design review.
- Web-search trusted-source allowlist contents; search vendor + API key provisioning; per-day web budget ($0.50 proposed); whether web may refresh stale catalog prices (v1: no); whether the contractor may paste URLs for fetch (v1: search-result URLs only).
- Photo-intake vision capability (Family E): which mechanism, if any.
- Crew-group data model (Family C): new tables or reuse of existing team structures.
- Waste-factor defaults, rounding policy, and whether takeoff outputs may enter a customer-sendable estimate pre-review (Family B — in the in-flight design's §12).
- Authenticated staging observability probe + action span (owed from the flags lane).

## 13. Deferred — recorded, not lost

- **Live supplier price check** (ABC sandbox pricing wired into a tool). Needs ABC wiring + #711 resolution + Phase 3 store decision. Out of scope for these lanes; revisit after ABC Phase 3 unblocks.

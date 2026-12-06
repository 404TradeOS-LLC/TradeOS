---
status: current
owner: platform
last_verified: 2026-09-10
source_of_truth: false
related_code:
  - app/modules/ai-estimate-assist
  - app/modules/knowledge-runtime
  - app/modules/costbook/provenance.ts
  - app/scripts/vendor-knowledge-engine.js
  - app/backend/routes/aiEstimateAssist.routes.ts
  - web/src/app/(app)/projects/[id]/estimates/[estimateId]/assist/page.tsx
  - web/src/components/estimate-assist
---

# AI Estimate Assist

## Saved-line identity reconciliation — 2026-10-31

After the structured Apply route acknowledges a request, full review performs the existing authorized `GET /api/v1/estimates/:id` read before presenting success. Every newly applied line must be present by the acknowledged line-item ID and must match the retained reviewed target, quantity and normalized description. Idempotent source-key or existing-line skips now include the matched `lineItemId`, so a retry after an unconfirmed response can reconcile the same saved line through that read instead of treating a skip reason or count as identity proof.

The client reports Saved & verified only after reconciliation. If the read fails, omits an acknowledged line or returns a mismatch, the request remains in conservative unconfirmed recovery and the review stays locked for exact-body retry. Rejected, unresolved and pending review-only skips never count as saved. The authorized Estimate route retains its existing `crm.read` permission and organization-scoped service lookup; Apply retains `billing.write`, signed review tokens, the advisory lock and Estimate Engine writes. No status endpoint, schema/RLS change, automatic retry or financial recalculation is added. Saved-line identity does not certify current pricing evidence, which remains a separate review boundary.

The opt-in Beta Evidence S053 scenario is the authenticated acceptance for this boundary: after Apply it joins acknowledged saved IDs to the retained reviewed payload and authorized Estimate detail read, checks visible verified rows, hard-reloads the builder, and requires the same IDs, target links, descriptions and persisted quantities. The separate tenant-isolation lane requires foreign Estimate detail GET to return 403/404; S053 also probes foreign Athena draft/apply denial. Source checks do not certify a deployed run.\n\nFigma updates the existing acknowledged-result frames in place at 390 `1064:28688`, 768 `1064:28782`, 1024 `1073:29301` and 1440 `1065:28715`. The result explicitly separates verified saved identity from unverified pricing provenance. The layouts use the existing StatusBadge and PricingProvenance components and retain the same Items return actions.

## Frozen Apply recovery — 2026-10-31

Full review serializes one Apply request before sending it. Pending entry blocks duplicate writes, Scope/suggestion edits and regeneration. Transport/server faults and transient or unknown statuses retain the exact request body; only explicit Retry unchanged review sends it again. The review stays locked and offers Check saved Items. A first-attempt known refusal (HTTP 400, 403, 404 or 409) releases the snapshot for correction and displays rejection details. Authentication (401), timeout (408), rate limit (429), unknown status and invalid-success-body errors remain conservative. If an earlier response was unconfirmed, even a later known refusal cannot prove that the original write was absent, so that original snapshot remains retained.

Acknowledgement unlocks review; suggestion edits clear the prior summary/error. Failure restores initiating-button keyboard focus only if the user has not focused another control. The page is keyed by Project/Estimate; current-record guards suppress obsolete callbacks. The authenticated proxy, signed-token payload, existing Apply route and Estimate Engine are unchanged. No new idempotency endpoint, schema, auth/RLS, financial calculation, dependency or automatic retry. Result counts and idempotency-skip reasons are not certified saved-line identity.

Verification: the original eight helper cases and four production-component browser cases passed at code head `3f570e7` in [Verify repository 41234398010](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/41234398010), with 569 web tests, 55 browser cases, 189 PostgreSQL integration tests and lint/build/type checking. Four unconfirmed-state renders were inspected (artifact 13054428374, expires November 7). Review then reproduced a 400-rejection lock with a failing test; the correction adds first-rejection edit/reapply and earlier-unknown-history regression coverage. Local current checks: 11 helper cases plus 15 existing contracts passed (26 total). Four expanded browser cases include rejected/editable recovery and corrected-payload submission; exact-head hosted evidence is tracked in [PR #840](https://github.com/404TradeOS-LLC/TradeOS/pull/840). Synthetic transport/Next Link do not prove authenticated persistence/tenant isolation. Local full dependencies/Git checkout remain unavailable; current-head checks, review, saved-line reads, footing persistence and financial continuity remain distinct gates. No full visual parity, deployment, Design Complete or Ready for Dev claim for the entire workflow.


## Purpose

Provide advisory estimate suggestions grounded in the tenant cost book and reviewed by a human before anything reaches the estimate.

The backend also exposes a structured AI estimating engine path for contractor-language scopes. It parses scope text, matches Knowledge Runtime candidates, resolves them to existing app-owned cost items or assemblies, retrieves pricing through the costbook and assembly services, and stages a structured draft for human review.

## Persisted Scope check (DES-10-F1)

The estimate builder is the editing surface for the one footing question. The API selects the question from the saved project scope and persists the normalized answer on the authenticated draft Estimate. The response restores the same answer after reload. A conflict requires reloading the current answer before submitting the retained note against the newer revision. A save against a finalized estimate is a different 409 (`details.code` `ESTIMATE_FINALIZED`): the form shows a read-only way back to Scope instead of offering a retry, and review navigation waits while a clarification save is pending.

Structured review picks up the saved clarification when its input matches the saved project scope. The note appears under Athena understood and contributes a footing-review warning. It is kept out of the quantity parser. A site-check assumption and a detailed field note both require human verification before a contractor includes footing replacement. Item generation and application use the existing review controls.

## Saved-scope interpretation on read (ATHENA UNDERSTOOD, Option A — 2026-11-30)

The assist page used to show the "Athena understood" summary only after a fresh draft generation in the same session, because the parsed scope was never persisted anywhere — only the footing clarification is stored. `GET /api/v1/estimates/:id/ai-estimator/interpretation` (requires `billing.read`) closes that gap by re-deriving `{ parsedScope, clarification }` deterministically from the saved project scope on every read: the same Knowledge Runtime match and local scope parser `POST /ai-estimator/draft` uses, but with no line items, no generation record, no activity entry, and no LLM call. The assist page fetches it server-side on load (a failed read leaves the page manual-only) and seeds the "Interpreted scope" and "Athena understood" sections until a fresh draft replaces it. `parsedScope` is null only when the project has no saved scope yet; `clarification` is null when the saved scope raises no applicable question. A fresh draft always takes precedence, and work categories still come only from a generated draft — the interpretation carries no line items and never feeds suggestions or apply.

## Scope-derived draft lines (beta item #4 — 2026-12-01)

The Dec 1 staging beta run described a four-item punch list (cleaning 11 windows; weatherstripping on two garage doors; one entry-door bottom seal; cleaning and painting a small 8×8 patio) and got an estimate with 0 line items, then 6 unrelated package suggestions — one of which, "Full Kitchen Finish Package - 200 SF", carried qty 64, the patio's area. Two root causes, both in `structuredEstimator.ts`:

1. Draft lines came only from Knowledge Engine matches, so work the catalog has no package for produced nothing. `POST /ai-estimator/draft` now also parses the scope itself into items — one per clause (split on `;`, `,` or newline), each with only the quantities written in that clause (dimensions incl. `8×8`, unit-bearing numbers, bare counts such as "11 windows", word numbers such as "two doors") — and emits them first as `source: "scope-parse"` draft lines: the contractor's own words, the item's own quantity, `targetId` null, `unitCost` 0, `provenanceStatus` `"placeholder"`, no review token. A clause yields a line only when it carries a quantity, so quantity-less, uncertain, or suspicious input ("asdf qwer zxcv", the prompt-injection probe) still drafts zero lines and stays `blocked`. Scope lines apply as $0 custom lines through the existing Estimate Engine path and are priced in the builder.
2. Candidate quantities were scope-global: the first matching-unit quantity in the whole scope was stamped on every candidate with that unit. A candidate may now only draw a quantity from a clause it attaches to (a shared content token of ≥4 letters with the clause text); otherwise it defaults to 1 with a "confirm measurement" warning. The draft is `blocked` only when nothing resolves *and* there are no scope lines; with scope lines it is `needs_review` with a pricing warning and an overlap warning when packages are also present.

Apply (`POST /ai-estimator/apply`) accepts a target-less accepted line as a scope line: it needs a description and a unit (`unitOfMeasure`, one of `EA|SF|LF|CY|SQ|HR|JOB`) and no review token — the token binds a priced target, and a scope line has none; its description, quantity, and unit are already reviewer-editable, and the same custom line can be created directly in the builder. Idempotency uses a separate `ai-estimator:scope:v1:` source key. A line naming a target kind but no target is still skipped. The full-review client verifies an applied scope line as a custom line (no assembly/cost item, reviewed unit, quantity, and description) and renders it as "saved as a custom line from your scope".

Not changed in this slice: the legacy `POST /ai-suggestions` path had the same scope-global quantity derivation (`service.ts` `deriveQuantity`) and no scope lines — that is fixed by the follow-up slice below (beta item #4b). The Knowledge Runtime matcher's token scoring is fixed by the AIE-009 remainder PR: stopwords no longer score as matched keywords, the rerank boosts and `scoreNameMatch` are whole-word only, and the duplicated scope-parse copies in `structuredEstimator.ts` are deleted in favor of `scopeItems.ts`. The Athena contractor benchmark pins the new behavior (no expectation changes were needed).
## Scope-derived suggestion lines on the legacy path (beta item #4b — 2026-12-01)

The Dec 1 staging beta run described a four-item punch list (cleaning 11 windows; weatherstripping on two garage doors; one entry-door bottom seal; cleaning and painting a small 8×8 patio) and got an estimate with 0 line items, then 6 unrelated package suggestions — one of which, "Full Kitchen Finish Package - 200 SF", carried qty 64, the patio's area. The structured draft path (PR #1231, merged) fixed both root causes for `POST /ai-estimator/draft`; the legacy `POST /ai-suggestions` path had the same two defects, fixed here with the same pattern:

1. Suggestions came only from Knowledge Engine matches, so work the catalog has no package for produced nothing. `POST /ai-suggestions` now also parses the scope itself into items — one per clause (split on `;`, `,` or newline), each with only the quantities written in that clause (dimensions incl. `8x8` and `8×8`, unit-bearing numbers, bare counts such as "11 windows", word numbers such as "two doors") — and emits them first as `source: "scope-parse"` suggestions (`kind: "scope"`): the contractor's own words, the item's own quantity, `targetId` null, no price yet, `provenanceStatus` `"placeholder"`, confidence 100. A clause yields a line only when it carries a quantity, so quantity-less, uncertain, or suspicious input still drafts zero scope lines. The per-clause parsing lives in `app/modules/ai-estimate-assist/scopeItems.ts`. The structured path (PR #1231, merged) carried its own copies in `structuredEstimator.ts`; the AIE-009 remainder PR deleted those copies, so both paths now import the per-clause parsing from `scopeItems.ts`.
2. Candidate quantities were scope-global: `deriveQuantity` took the first matching-unit quantity in the whole scope and stamped it on every candidate with that unit. A candidate may now only draw a quantity from a clause it attaches to (a shared content token of ≥4 letters with the clause text); otherwise it defaults to 1 with a "confirm measurement" `reviewWarnings` entry. `deriveQuantity` survives only for the no-match fallback package, which fires only when no scope item parsed and no candidate matched.

Apply (`POST /ai-suggestions/apply`) accepts a target-less accepted scope line (`source: "scope-parse"`, `kind: "scope"`): it needs a description and a unit (`unit`, one of `EA|SF|LF|CY|SQ|HR|JOB`, default `EA`) and applies it as a $0 custom line through the existing Estimate Engine path. Idempotency uses a separate `ai-estimator:scope:v1:` source key, and an idempotent skip names the saved `lineItemId`. A targeted line naming a target kind but no target is still skipped. The contextual Athena panel (`web/src/components/estimate-assist/contextual-athena-panel.tsx`, the live caller of this path) renders scope lines with a "Scope" badge and their review warnings, and adds them via the custom line-item endpoint (`POST /estimates/:id/line-items`, `unitCost: 0`). The full-review workspace marks a legacy scope line with `isScopeLine` (from its `source`) so it badges as "From your scope" and applies through the structured apply path with its reviewed unit, like a structured scope line.

Not changed in this slice: the Knowledge Runtime matcher's token scoring is fixed by the AIE-009 remainder PR (stopword list, whole-word rerank boosts and `scoreNameMatch`, duplicated scope-parse copies deleted in favor of `scopeItems.ts`); the Athena contractor benchmark pins the new behavior (no expectation changes were needed).

## AM-003 — mixed window + roof-flashing scope (2026-12-02)

The one failing AIE-031 eval case — "Install new windows and repair roof flashing." expected trade Windows and a window assembly in the top 5 — had two root causes, both fixed in the matcher, not the fixture. (1) Classifier: `classifyScope` (`app/modules/project-intake/classifier.ts`) counted raw keyword hits whole-scope, so the secondary repair (Roofing 2: "roof" + "flashing") outvoted the lead work (Windows 1: "window"). It now breaks a near-tie by lead work: whole-scope scoring is unchanged, so single-clause scopes behave exactly as before; when the count winner leads the first-mentioned trade by at most one hit, the scope's own ordering decides; a clear winner (margin > 1) still wins outright. (2) Ranking: `searchKnowledgeRecords` (`app/modules/knowledge-runtime/repository.ts`) counted every linked line item's keywords at 14 points each, so a "Remodel" grab-bag package matched [install, roof, flashing] through one line item and outranked the package the scope names (58 vs 14). A keyword match now counts only when the record's own name or category names it — linked-item and trade keywords no longer earn 14-point matches (the trade signal is already covered by the +10 trade bonus) — and matching is plural-insensitive (`keywordsMatch`: "windows" meets "window" in keywords, description, and trade checks). The window package now ranks 2nd/3rd for AM-003. Measured: eval 20/20, retrieval F1 1.0, estimate accuracy 1.0 (8/8), aggregate 1.0; the floors (F1 1.0, accuracy 0.875, aggregate 0.9375) are unchanged — raising a floor is a separate decision. The same plural fix widens Costbook reference search: "window" now returns 55 cost items (was 48) — five Windows-category items and two items whose notes say "windows" that exact matching missed, zero removed; the pagination test now pages until the cursor runs out instead of assuming two pages. No request or response field changed; `confidence` values for scopes whose words appear only in a package's line items may drop. Regression test in `app/tests/knowledge-runtime.service.test.ts`.

## Stated-total scope parsing (fix-list item 17, part 2 — 2026-12-04)

`parseScopeItemsForStatedTotal` (`app/modules/ai-estimate-assist/scopeItems.ts`) is the stated-total path's scope variant, not an extension of the draft/suggestion parser above. It splits the scope on numbered-list markers, newlines, and semicolons — never commas — and keeps quantity-less clauses as qty-1 lines (a clause with no written quantity is still a line the contractor prices, e.g. "Final detail cleaning" → 1 EA). The Knowledge Runtime matcher is not involved; the scope source is `Project.simpleScope` (or pasted scope text). Per-clause quantities only, same as the draft path. The Crowell Condo #3 scope parses to 7 lines (600 SF flooring cleanup, 11 windows, 5 labor hrs touch-ups among them). Regression coverage: `app/tests/athena-stated-total.test.ts` and eval fixture ST-001 (`npm run athena:eval`).

## Source code locations

- `app/modules/ai-estimate-assist/*`
- `app/modules/knowledge-runtime/*`
- `app/modules/shared/quantityText.ts`
- `app/backend/routes/aiEstimateAssist.routes.ts`
- `web/src/app/(app)/projects/[id]/estimates/[estimateId]/assist/page.tsx`

## Core models

- this module produces suggestion DTOs rather than owning a separate persisted app model in the current repository

## Routes

- estimate-assist routes mounted under `/api/v1/estimates/*`
- `GET /api/v1/estimates/:id/ai-estimator/interpretation` — re-derive the saved scope's parsed scope + clarification on read (ATHENA UNDERSTOOD Option A); requires `billing.read`; no draft, no writes, no LLM call
- `POST /api/v1/estimates/:id/ai-suggestions` — generate advisory suggestions; requires `crm.read`
- `POST /api/v1/estimates/:id/ai-suggestions/apply` — apply reviewed suggestions; requires `crm.write`
- `POST /api/v1/estimates/:id/ai-estimator/draft` — structured estimator draft; requires `billing.write`
- `POST /api/v1/estimates/:id/ai-estimator/apply` — structured estimator apply; requires `billing.write`
- knowledge-runtime routes mounted under `/api/v1/knowledge/*`

## Permissions

Route-level permission checks were added in `app/backend/controllers/aiEstimateAssist.controller.ts` (previously relied on org-membership alone). See [RBAC_MATRIX.md](../RBAC_MATRIX.md) for the full role/permission mapping.

## Lifecycle and statuses

- assist output is advisory only
- accepted suggestions still flow through the ordinary estimate line-item paths
- successful authenticated structured estimator draft generation also persists an addressable, tenant/actor-scoped metadata record without raw prompt or model content; it does not create estimate line items
- accepted reviewed lines call the existing Estimate Engine line-item path and never write estimate lines directly from generated output
- legacy apply accepts a target-less accepted scope line (`source: "scope-parse"`) as a $0 custom line in its reviewed unit, with a separate `ai-estimator:scope:v1:` source key; no costbook target is required, because there is no priced target to bind and the same custom line can be created directly in the builder
- structured estimator draft lines with resolved targets include server-signed review tokens binding the estimate, organization, draft line, target kind, target ID, engine version, and issue time
- structured estimator apply validates accepted targets against org-scoped active cost items or assemblies before writing, requires accepted lines to present matching unexpired review tokens, skips fabricated or foreign targets with the same safe reason, serializes concurrent apply attempts per estimate with the existing transaction-scoped PostgreSQL advisory lock (executed through Prisma `$executeRaw` because the lock function returns `void`), and uses server-built `sourceKey` values plus existing-line reconciliation for retry protection
- target resolution searches organization Costbook rows only (beta item #5, 2026-12-01): both the legacy `searchPotentialTargets` and the structured `searchTargets` pass `includeReference: false`, so Knowledge Engine reference rows (`knowledge:` ids, no DB row) can never resolve as a suggestion or draft target — pricing would fail and apply could not validate the synthetic id. Reference rows are still surfaced read-only in the estimate builder's search results for browsing; they must be imported into the org Costbook before they can be priced or added.
- scope lines (beta item #4, 2026-12-01) are the exception to the review-token rule: an accepted line with neither a target ID nor a target kind applies as a $0 custom line in its reviewed unit, with a separate `ai-estimator:scope:v1:` source key; no token is issued or required, because there is no priced target to bind and the same custom line can be created directly in the builder
- structured estimator apply accepts the draft generation ID and, for owner/admin reviewers, records append-only review provenance (reviewer, outcome, bounded apply counts) inside the existing transaction; signed review tokens still bind accepted lines to server-generated draft targets without storing the full contractor prompt

## Frontend surfaces

- `/projects/[id]/estimates/[estimateId]/assist`

## Tests

- `app/tests/ai-estimate-assist.service.test.ts`
- `app/tests/ai-estimate-assist.scope-lines.test.ts`
- `app/tests/structured-ai-estimator.service.test.ts`
- `app/tests/ai-estimate-assist.controller.test.ts`
- `app/tests/quantityText.test.ts`
- `app/tests/knowledge-runtime.service.test.ts`
- `app/tests/knowledge-runtime.matcher.test.ts`
- `app/tests/knowledge-runtime.controller.test.ts`
- `app/tests/knowledge-runtime.provenance.test.ts`
- `app/tests/costbook-candidate-cost-item.schema.test.ts`
- `app/tests/knowledge-runtime.trade-inference.test.ts`
- `app/tests/costbook-candidate.service.test.ts`
- `app/tests/costbook-candidates.rls.integration.ts`
- `app/tests/costbook-research-candidates.migration.test.ts`
- `app/tests/knowledge-runtime.item-provenance.test.ts`
- `app/tests/knowledge-runtime.assembly-provenance.test.ts`

## Implementation notes

- `knowledge-runtime/repository.ts` now imports the shared `round2()` helper from `estimate-engine/formulas.ts` instead of defining a duplicate private copy (cleanup only; matcher/scoring behavior unchanged)
- Quantity extraction from contractor scope text (`knowledge-runtime/matcher.ts`'s quantity cue, `ai-estimate-assist/structuredEstimator.ts`'s `extractQuantities`, and `ai-estimate-assist/service.ts`'s `deriveQuantity`) no longer uses `/(\d+(?:\.\d+)?)\s*(unit…)\b/` regexes. Those patterns backtracked polynomially on digit runs (CodeQL `js/polynomial-redos` #33–#37, #39): a 10,000-digit scope — the controller caps `scopeOfWork` at 10,000 chars — cost ~430ms per pattern, ~2s across the estimator's patterns. The shared linear-time scanner in `app/modules/shared/quantityText.ts` (`findNumberUnitMatches`) preserves the regexes' leftmost-match semantics (same numbers, units, word boundaries, and `sq`-vs-`sq ft` disambiguation) with no backtracking — the same 10,000-digit scope scans in ~2ms. Behavior is pinned by a differential test (`app/tests/quantityText.test.ts`) that asserts the scanner agrees with the original regexes on a curated corpus plus 300 seeded pseudo-random fragments. No API contract, quantity value, confidence score, or matched target changed.
- `StructuredAIEstimatorService` is the backend orchestration layer for contractor-language-to-estimate drafts. It is deterministic today, tool-run-oriented, and reuses `KnowledgeRuntimeService`, `CostDatabaseService`, `AssembliesDatabaseService`, and `EstimateEngineService`.
- Every Knowledge Runtime record, search result, matcher output, `AIEstimateSuggestion`, and `StructuredEstimateDraftLineItem` now carries a `provenanceStatus` field (`"documented" | "unverified-legacy" | "placeholder"`, defined once in `app/modules/costbook/provenance.ts` and re-exported from `knowledge-runtime/types.ts` and `ai-estimate-assist/types.ts`). It is resolved per-trade from `packages/knowledge-engine/knowledge/knowledge/trade-progress.json`'s new `provenanceStatus` field (`knowledge-runtime/repository.ts`'s `resolveTradeProvenanceStatus()`), defaulting to `"unverified-legacy"` for any trade the field is missing or unrecognized on, or whose trade could not be inferred at all — never silently to `"documented"`. Per the 2026-09-08 Costbook/Knowledge Engine audit (`docs/reports/COSTBOOK_KNOWLEDGE_ENGINE_AUDIT_2026-09-08.md`), all 24 legacy "Stable" trades are currently `"unverified-legacy"` (no per-item source/timestamp/confidence trail exists for them — except the seven founder-rate punch-list lines added Dec 3, 2026, fix-list item 17, which carry documented item-level provenance) and the Tree Service trade is `"placeholder"` (its own per-item files self-label `pricingStatus: "PLACEHOLDER"`); no trade is currently `"documented"`. `matchScopeDeterministically()` (`knowledge-runtime/matcher.ts`) also appends an explicit `reviewWarnings` entry naming the non-`"documented"` status whenever a match includes one, so this caution reaches `/api/v1/knowledge/match` and the structured estimator's aggregated `validation.warnings` without changing any pricing, confidence score, or matched-target behavior. This is additive to every response shape it touches; no existing field was removed or renamed.
- `app/modules/costbook/candidateCostItem.ts` defines the governed candidate contract, while `CostbookCandidateService` persists it through the Stage 6 reviewed queue. Creation starts every candidate at `"candidate"`; only an authenticated `costbook.manage` reviewer can approve/reject it, and promotion re-validates the human-review gate before writing new org-scoped Costbook component rows. See `docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md` for the full pipeline.
- `knowledge-runtime/repository.ts`'s `inferTrade()` was rewritten (2026-09-08) from raw substring matching plus array-order resolution to a deterministic, word-boundary/token-aware classifier that checks `category` before `name`, ranks matches by specificity instead of array position, and returns `null` on a genuine tie rather than guessing. This fixed a real defect (trade `"Trim"` matched inside the word `"trimming"`, misclassifying the sole Tree Service assembly-index record), corrected 152 other cost-item/assembly trade attributions to match their own curated `category` field, and left 89 genuinely multi-trade assemblies (`"Remodel – Kitchen/Bathroom/Exterior/Misc – N"`) reporting `null` instead of an arbitrary guess. Zero cost items lost classification; no pricing value or Costbook record changed. See `docs/reports/KNOWLEDGE_TRADE_INFERENCE_AUDIT_2026-09-08.md` for the full corpus audit and `app/tests/knowledge-runtime.trade-inference.test.ts` for the regression coverage.
- `packages/knowledge-engine/schemas/cost-item.schema.json` now defines nine optional per-item provenance/source fields (`provenanceStatus`, `sourceName`, `sourceUrl`, `sourceIdentifier`, `sourceDate`, `retrievedAt`, `confidence`, `reviewedBy`, `reviewedAt`), mirroring the relational Costbook's candidate-contract vocabulary. `knowledge-runtime/repository.ts`'s `resolveItemProvenance()` (2026-09-09) prefers an item's own well-formed `provenanceStatus` over its trade-level default when present, and surfaces the other fields on `KnowledgeCostItemRecord.metadata` only when present and non-blank; an unrecognized `provenanceStatus`/`confidence` value is treated as absent rather than trusted. This was a contract/validator addition only when it landed — no item in the canonical export carried any of these fields then. As of Dec 3, 2026 (fix-list item 17), exactly seven items carry them (the founder-rate punch-list lines, Billy Showalter's stated contractor rates); resolved output for the other 1,795 items is byte-identical to before. A new deterministic, read-only audit (`npm run costbook:audit-provenance` at the repo root) reports missing/invalid provenance, source, confidence, timestamp, and structural (duplicate ID, non-numeric cost, dangling assembly reference) issues as counts with examples, never failing the run on a missing-metadata warning. See `docs/reports/COSTBOOK_ITEM_PROVENANCE_METADATA_2026-09-09.md`.
- The 2026-09-10 follow-up work closed four of the five next-slice items that report recommended: (1) `packages/knowledge-engine/schemas/assembly.schema.json` gained the same nine optional fields as `cost-item.schema.json`, with a matching `resolveAssemblyProvenance()` in `knowledge-runtime/repository.ts` — schema/contract symmetry only, no assembly in the canonical export carries any of these fields yet; (2) `packages/knowledge-engine/scripts/approve-batch.py` (the real batch-merge gate) and `scripts/validate_batch.py` now reject a newly submitted `cost-items` batch missing or misusing `provenanceStatus`/`sourceName`/`sourceDate`/`retrievedAt`/`confidence`, and `scripts/next-batch.py`'s generated prompt states the requirement up front — this only gates new submissions, never touches merged items; (3) `AIEstimateSuggestion` and `StructuredEstimateDraftLineItem` gained an optional `provenanceDetail` field (`extractProvenanceDetail()` in `ai-estimate-assist/types.ts`), populated from the matched Knowledge Runtime record's `metadata`, and the AI Estimate Assist UI now renders a provenance-status badge plus source/date/confidence text on every suggestion card, matched-assembly/cost-item panel, and knowledge search result; (4) `npm run costbook:audit-provenance` is now a required, blocking CI job (`Costbook provenance audit`, part of the `App lint, unit tests, and build` summary in `.github/workflows/verify-repository.yml`) — blocking only on structural corpus defects, never on missing-provenance warnings. The fifth item (populating real, cited provenance for a pilot item subset) is now done for seven founder-rate lines (Dec 3, 2026, fix-list item 17) — see Deferred work below.
- AIE-011 document intelligence (Dec 4, 2026) adds a second Knowledge Runtime read surface alongside the vendored corpus: `app/modules/knowledge-runtime/documentSearch.ts` (Postgres full-text search over the shared `knowledge_document_passage` table, plus a pure in-memory twin for the offline eval) and `app/modules/knowledge-runtime/documentImporter.ts` (reviewer-approved manifest import, offline dry run, transactional publish under the ingestion flag). It does not change the estimator: `searchKnowledgeRecords`, `matchScope`, suggestion and draft generation, confidence scores, and matched targets are untouched, and no document passage ever becomes a priced line — document evidence cannot promote a quoted amount. The catalog surface is the read-only References view (`/costbook/references`, `web/src/lib/costbook-documents.ts`); the Athena surface is the `knowledgeEngine` provider's `documents` field, consumed only by the claim builder as `"document"` evidence.

## Known limitations

- no autonomous estimate writes
- runtime is deterministic and read-only
- all generated drafts require human review before line items are applied
- live integration/RLS verification requires the Docker-backed `npm run test:integration` harness
- raw contractor prompts, generated output, tool arguments, and tool results are excluded from generation metadata; apply relies on review tokens, server-side org target validation, human review status, append-only review provenance, and source-key replay protection
- `packages/knowledge-engine/` (the actual data `knowledge-runtime` reads) lives outside `app/` at the repo root. Vercel's `tradeos-costbook` project deploys with Root Directory `app`, so that data is not present at runtime in production by default — `app/scripts/vendor-knowledge-engine.js` copies it into `app/vendor/knowledge-engine/` as a build step (`npm run build`), `app/vercel.json` explicitly includes `vendor/knowledge-engine/**` in the `index.ts` function bundle, and `resolveKnowledgeEnginePaths()` (`app/modules/knowledge-runtime/loader.ts`) checks the process-root vendored path plus source-layout and compiled-`dist` candidates before falling back to its original repo-root search for local development. This was previously broken in production — every knowledge-runtime route (including `GET /api/v1/knowledge/stats`, used by the dashboard and this page) threw `"Unable to locate the TradeOS repository root for Knowledge Engine loading"` — because JWT verification was itself broken until a separate fix, so no request had ever actually reached this code path in production before. `web/src/app/(app)/dashboard/page.tsx` and this page's `getKnowledgeStats`/`getKnowledgeTrades` calls are also now wrapped in `.catch()` fallbacks to their existing null/empty UI states, so a future knowledge-runtime failure degrades gracefully instead of crashing the whole page into the generic error boundary.

## Deferred work

- any broader learning loop or external-model expansion beyond the current advisory scope
- Stage 6 candidate persistence, review, and promotion are implemented; Stage 7 regeneration of the Knowledge Engine export from governed Costbook data remains future work.
- item-level and (as of 2026-09-10) assembly-level provenance are now schema-supported and resolved when present, and as of Dec 3, 2026 the canonical `packages/knowledge-engine/exports/json/costbook.json` export carries seven items with these fields populated — the founder-rate punch-list lines (fix-list item 17), i.e. the founder's own stated contractor rates, documented rather than verified pricing (per the Athena README, `documented` does not mean verified) — and still zero assemblies. Populating a real pilot subset was attempted on 2026-09-10 and deliberately not completed: no genuinely authoritative, freely-licensed source exists at this corpus's granularity (state DOT bid-price data is public but civil/highway-scale; the corpus's one branded item's real-world pricing only turned up unverifiable contractor-marketing aggregator sites) — see `docs/CURRENT_STATE.md`'s "Costbook provenance follow-up slice (2026-09-10)" section for the full finding. This needs a licensed cost-data source or a qualified estimator's own verified rates, not open-web research.

## Last verified date

2026-12-03

## Validation runtime compatibility

Estimate-assist generation, clarification and target IDs retain their existing UUID-shaped input contract through `z.guid()` under patched Zod 4. Scope defaults and the one-question interaction are unchanged. The upgrade adds no estimate approval, pricing mutation, regeneration or tenant access authority. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.


Knowledge Runtime fallback retrieval matches complete words in catalog
descriptions and word sequences in names and categories. A scope term such as
`wall` does not select a wallpaper-only record on the basis of that substring.

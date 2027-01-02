---
status: current
owner: platform
last_verified: 2026-08-28
source_of_truth: false
related_code:
  - app/modules/estimate-engine
  - app/backend/routes/estimateEngine.routes.ts
  - web/src/app/(app)/projects/[id]/estimates
  - web/src/lib/estimate-compare.ts
  - app/modules/athena-tools/estimator
  - app/tests/estimate-costbook-snapshot.test.ts
---

# Estimating

## Saved-line identity reconciliation — 2026-10-31

See [AI Estimate Assist](ai-estimate-assist.md#saved-line-identity-reconciliation--2026-10-31) for the owning Apply acknowledgement and authorized read-after-write contract. Estimate Engine pricing snapshots and calculations are unchanged; this slice verifies which saved line was acknowledged, not whether its stored cost is current.

## Frozen Apply recovery — 2026-10-31

See [AI Estimate Assist](ai-estimate-assist.md#frozen-apply-recovery--2026-10-31) for the owning request-snapshot, rejection and retry contract. Estimate Engine writes and financial calculations are unchanged.


## Estimate full-review scope continuity — 2026-10-31

The builder's header and contextual Athena review entry now share one guarded navigation path. Dirty draft scope is saved through the existing Project PATCH before navigation; failed saves retain the editor and never navigate, duplicate entry is blocked, and leaving the record suppresses late navigation. Unchanged scope and finalized estimates do not gain a new write. The builder is keyed by Project/Estimate so record changes start fresh local draft state.

Full review reads the authorized Project response, verifies that it owns the requested Estimate, and seeds the editor with saved `simpleScope`. Missing or mismatched pairs fail closed. It still starts without suggestions or a structured draft; generation and Add remain explicit. No scope is placed in URLs/browser storage, and no auth/RLS, schema, pricing, or backend contract changes.

This implements the intent of the Figma full-review continuity targets (390 `1098:30215`, 768 `1098:30274`, 1024 `1098:30333`, 1440 `1098:30399`), not full visual parity or end-to-end readiness. Local focused validation: 9 behavioral navigation/record-pair tests plus 15 existing Estimate mobile contracts passed (24 total). Full web tests, lint, TypeScript/build, component/browser and authenticated persistence/tenant evidence remain required; this environment contains only fetched source snapshots and has no web dependencies. Initial head 73702f3 passed 561 web tests, 47 existing component cases, lint/build, docs and 189 PostgreSQL integration tests. Code head `6c8056e` then passed [Verify repository 41218673255](https://github.com/404TradeOS-LLC/TradeOS/actions/runs/41218673255): 561 web tests, all 51 component cases (including four new real-Builder cases at 390/768/1024/1440), web lint/build/type checking and 189 PostgreSQL integration tests. The four retained failure screenshots were inspected. A subsequent cleanup only removes the unused fixture variable found by code-quality review; final-head checks remain a merge gate. Synthetic router/transport do not establish authenticated durable reload or tenant denial. No merge, deployment or completed numbered sprint is claimed.


## Purpose

Own estimate creation, line-item pricing, pricing mode changes, duplication, comparison, and finalize-to-ready behavior.

## Source code locations

- `app/modules/estimate-engine/*`
- `app/backend/routes/estimateEngine.routes.ts`
- `web/src/app/(app)/projects/[id]/estimates/**`

## Core models

- `Estimate`
- `EstimateLineItem`

## Routes

- `/api/v1/estimates/*`
- `GET /api/v1/estimates` — organization-scoped work-queue read (see below)

## Organization work-queue read

`GET /api/v1/estimates` (`EstimateEngineService.listOrganizationQueue`) returns every non-deleted estimate in the caller's organization, newest-activity-first, for dashboard/reporting/future-Athena-tool consumers that need a company-wide view rather than a single project's estimates.

- **Scope:** organization-wide; every authenticated organization member with `crm.read` may call it (every canonical/legacy role has that permission — see [RBAC_MATRIX.md](../RBAC_MATRIX.md)). Organization scope is derived from the authenticated request context, never a caller-supplied id, and is enforced both in the query (`orgId` predicate) and by forced RLS on the `estimates` table.
- **Filters:** `status` (comma-separated, accepts multiple canonical statuses in one request and transparently matches legacy raw synonyms — see `docs/WORKFLOW_LIFECYCLES.md`), `updatedAfter`, `updatedBefore`.
- **Pagination:** opaque cursor, default page size 25, maximum 50, ordered by `updatedAt desc, id desc` with the id as a stable tie-breaker; an invalid cursor returns `400` rather than silently restarting from page 1. Response is `{ items, total, nextCursor }` with an exact filtered `total`.
- **Response fields:** `id`, `projectId`, `projectName`, `customerName`, `status`, `amount` (`totalPrice`), `revision` (the existing `version` field — Estimate has no separate document-number field), `createdAt`, `updatedAt`. No `orgId` on individual items.
- **Explicit column list (#1093):** the query selects exactly the columns the queue item consumes (plus the project/customer names) instead of select-all, mirroring the invoices queue's explicit-column raw SQL. A select-all read 500s the whole queue when the database lags the code by an additive column — production proved it when the DES-10-F2 review-checklist columns did not exist yet and Today marked "Estimates in progress" unavailable. A future additive column degrades one field, not the queue.
- Shares the cursor/limit helpers in `app/modules/shared/pagination.ts` and the legacy-status expansion helper in `app/modules/shared/statusFilter.ts` with the equivalent Proposals and Invoices queue reads, so all three resources use one consistent pagination/filter strategy.

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md).

Current enforced rule:

- estimate mutations are draft-only until the estimate is finalized to `ready`
- `ready` is the internally finalized state; this slice does not add customer delivery, viewing, or approval endpoints
- proposal creation is refused for draft estimates; finalization backfills the stored price on any legacy proposal that was created without one
- `Estimate(projectId, version)` is unique and estimate creation serializes on the project row before allocating the next version
- reviewed Costbook line-item replay may supply `sourceKey` for idempotency; the Costbook picker generates a key for each catalog add request

## Costbook provenance and pricing snapshots

Estimate line items preserve the Costbook source and price that existed when the line was created. `costItemId` or `assemblyId` identifies the source, while persisted `unitCost` and `lineCost` are historical pricing snapshots rather than live pointers to current Costbook pricing. Catalog-backed lines also persist `pricing_snapshot_json` (price date + D1/D2 freshness at capture). Unpriced catalog sources (no priced labor/material/equipment component, including subcontractor-only) are refused server-side with a clear 400 — unpriced is never $0; an explicitly recorded $0 component is priced (DATA-1, 2027-01-01).

- recalculation of an existing Estimate uses persisted line costs and does not re-fetch current CostItem or Assembly unit cost
- changing later Costbook pricing does not silently mutate an already-created Estimate line
- a newly added CostItem or Assembly line resolves the current source cost at creation time and persists that value on the line
- estimate duplication/versioning copies the persisted source IDs and pricing values, preserving historical pricing context
- this verification does not add a second Estimate/Costbook integration path and does not introduce Athena Estimate writes

Focused regression coverage lives in `app/tests/estimate-costbook-snapshot.test.ts`.

## Price readiness signals (DES-10-F3)

The estimate detail response (`GET /api/v1/estimates/:id`) attaches a read-time `priceReadiness` signal per line item (`missing | current | warn | refresh | reject | unverified | owner-stated | null`), derived in `app/modules/estimate-engine/priceReadiness.ts` from the line's supplier-price evidence; the Price stage renders it as missing / to-review chips, an omission-check summary, per-cost-type counts, and a low-margin flag below a 10% gross-margin display threshold. The derivation never reprices a saved line: `missing` requires a zero saved `unitCost` with no priced source component (a $0 behind a priced component is an intentionally recorded $0); freshness applies the shared `priceFreshness()` tiers to the backing material's `lastPriceUpdate` as `RECENT_RETAIL_VALIDATION` (current ≤ 30 days, warn ≤ 60, refresh ≤ 90, reject > 90); a material price with no recorded update date is `unverified`; assembly lines aggregate their leaf cost items; lines with no supplier material price (custom, labor/equipment-only) carry `null` — except a priced-custom line applied from reference data, whose sourceKey names its corpus record and trust state, which reports `unverified` (needs review) instead of `null`. `owner-stated` (stated-total path, below) reports a contractor-stated rate instead of any supplier signal — even for a $0 line — so the Price stage shows "Contractor-stated rate" instead of "no supplier evidence" for these lines. Write-path line responses omit the field. If the readiness lookup fails, the detail read still succeeds and the lines carry no signal. Allowances and the offline notice are not part of this slice: no allowances model and no offline detection exist in the estimate flow.

Regression coverage lives in `app/tests/estimate-price-readiness.test.ts` and `web/src/lib/estimate-price-readiness.test.ts` plus the Price-stage contract in `web/src/app/(app)/projects/[id]/estimates/[estimateId]/estimate-price-readiness.test.ts`.

## Stated-total estimates (fix-list item 17, part 2)

A draft estimate built from a contractor-stated total instead of catalog prices (design `docs/athena/roadmap/stated-total-estimate-design.md`). The contractor states a total; Athena builds scope lines from the project's stored `simpleScope` (or pasted scope text) and prices them from the contractor's per-line hours or amounts; Athena sums and verifies against the stated total. No catalog pricing is consulted and no rate is invented.

- **Entry points:** Athena tool `tradeos.athena.tools.estimator.create-stated-total-estimate` (registered in `app/modules/athena-tools/registry.ts`, `draft_only` compensation) and `EstimateEngineService.createStatedTotal` (`app/modules/estimate-engine/service.ts`), reusing `addLineItemInTransaction` + `recalculate`. The scope parser is `parseScopeItemsForStatedTotal` (`app/modules/ai-estimate-assist/scopeItems.ts`): numbered-list/newline/semicolon splitting (never commas), quantity-less clauses kept as qty-1 lines; the matcher is not involved.
- **Schema:** `Estimate.pricingBasis` (`catalog` default | `stated-total` | `mixed`) and `Estimate.statedTotal` (nullable `Decimal(14,2)`, the stored anchor for the finalize-time variance gate — the variance cannot be re-derived from the lines alone, since they sum to themselves). Migration `20261204052153_add_estimate_pricing_basis`. The migration applies via the staging gate; it is not applied to production by this change.
- **Variance gates (§3):** variance = stated total − Σ line amounts (round2 cents). It blocks draft creation AND finalization, before any write: a refused creation writes nothing (no empty draft, no partial lines). Post-creation line edits can drift the sum; `finalize` re-checks the stored `statedTotal` against the post-`recalculate` subtotal and refuses (409) on drift.
- **Plug:** contractor-named provenance only — which line, how much, why (the named line absorbed the remainder). It never changes the arithmetic: the contractor's per-line numbers already carry the plugged amount. Athena never invents a plug.
- **Owner-stated lines:** `costItemId`/`assemblyId` null; `sourceKey` `athena:stated-total:v1:<estimateId>:<clauseIndex>` (`@@unique([estimateId, sourceKey])` idempotency via `createMany` + `skipDuplicates`). Duplication copies `pricingBasis` + `statedTotal` but the lines lose their sourceKeys (existing duplicate behavior), so the readiness derivation also recognizes a stated-total estimate's custom labor lines by basis; review attestations are not copied.
- **Margin (§6):** v1 suppresses the Low-margin badge for stated-total labor-only estimates — "Contractor rate — margin not applicable" — because the system holds no separate cost basis from which a margin could be computed. No labor-only pricing mode, no `recalculate()` change. Mixed estimates keep the existing flag.
- **Limits:** draft only. No sending, finalizing (beyond the variance gate above), invoicing, payments, catalog repricing, or bulk-entry UI. The builder's scope-step "Contractor total" input field is follow-up UI: the tool is invocable from Athena chat; the builder shows the contractor-stated label, stated total, and variance display.
- **Worked case:** Crowell Condo #3, $700.00 — 7 lines (tub deep clean 3 hrs $120; floor cleanup 2 hrs $80; cabinet paint 1.5 hrs $60; window cleaning 11 × $15 $165; touch-ups 3.875 hrs $155 with the $75 plug; final detail 2 hrs $80; switch install 1 hr $40). Touch-ups are 3.875 hrs, not 4 — 4 hrs would total $705 and contradict the $700 scope total.

Regression coverage: `app/tests/athena-stated-total.test.ts` (pure builder, parser, claims, Truth Protocol gate), `app/tests/athena-tools.estimator.create-stated-total-estimate.contracts.test.ts`, service tests in `app/tests/estimate-engine.service.test.ts`, and eval fixtures ST-001–ST-008 (`npm run athena:eval`: estimate accuracy 1.0, 16/16).

## Manual discount / stated total (Lane A, Dec 26, 2026 — dark)

A distinct, contractor-entered path for Billy's pricing pattern (hours known, total stated, small round-down: 9 labor lines, 27h × $30 = $810, stated $800). In the builder Price stage the contractor enters either a **discount amount** or a **stated total (before tax)**; the discount is derived as gross pre-tax sell price − stated total. Lines and hours are preserved exactly; the customer-facing label is "Discount" (−$10.00); internal variance against the stated anchor is shown honestly after later line edits (re-entering the stated total re-derives the discount). This does **not** weaken the Athena stated-total path above: its variance≠0 refusal (§12) is untouched, and manual discount is refused on `pricingBasis: "stated-total"` estimates.

- **Math:** fixed dollars off the pre-tax sell price (after overhead + markup/margin) in `recalculate()`; tax allocates on the discounted taxable share. `totalPrice` stays authoritative, so proposal `finalPrice`, portal (whole-dollar), PDF summary (SUBTOTAL − DISCOUNT + TAX = TOTAL), send-gate snapshot, and invoice lines (gross allocation + a `Discount` line) all foot to the discounted total.
- **Guards:** over-discount (negative total), negative discount (surcharge — use markup), stated total above gross, NaN/Infinity, and values past the `Decimal(14,2)` bound are refused in controller and service (`app/modules/estimate-engine/manualDiscount.ts`); an edit that would push a stored discount past the new sell price is refused (409), never clamped. Discount = gross ($0 total) and zero/clear are allowed.
- **Schema/flag:** `Estimate.discountAmount` (`Decimal(14,2)`, default 0) + `Estimate.manualStatedTotal` (nullable anchor), migration `20261226210000_add_estimate_manual_discount` (additive, CHECK ≥ 0, no RLS change). Entry is dark behind `ESTIMATE_MANUAL_DISCOUNT_ENABLED` (default OFF, exact `"true"`); a stored discount always applies in recalculation and clearing always works, so merging enables nothing in production.
- **Coverage:** `app/tests/estimate-manual-discount.test.ts` (exact Crowell case + edges + PDF/send/invoice footing), controller boundary tests in `app/tests/estimate-engine.controller.test.ts`.

## Internal Crew Plan (Billy, Jan 1 2027 — dark)

Every estimate can carry a Billy-only schedule/helper-allocation plan so help is allocated where it pays: deterministic logic (`app/modules/estimate-engine/crewPlan.ts`, no model call, no invented helper wage) reads hourly labor lines, keeps skilled work with the lead (tile, drywall finish, fixtures/faucet, spray, electrical/plumbing, concrete), gives volume work (wash/clean/mask/sand/roll-paint/demo/landscape) mostly to the helper, and recommends helper count, helper-days, day-by-day allocation, elapsed days solo vs with help, and a guardrail on helper share of labor hours (watch >40%, over >50%). The contractor edits helper count/days and per-line lead/helper hours in the builder Review stage; the saved plan (`Estimate.crewPlanJson`, migration `20270101170000_add_estimate_crew_plan`, additive nullable) copies into the job's manager-only accepted baseline on accepted-proposal job creation. Internal only — proposal, portal, invoice, and PDF renderers have no crew-plan input (regression-tested). Dark behind `ESTIMATE_CREW_PLAN_ENABLED` (default OFF, exact `"true"`; read and write both refuse while dark), so merging enables nothing in production. Coverage: `app/tests/estimate-crew-plan.test.ts`.

## Frontend surfaces

### Starter-component mapping keyboard contract

The existing mapping combobox keeps DOM focus in its search input. ArrowDown
opens the results and starts at the first compatible, unused Cost Item;
ArrowUp starts at the last. Further arrows move through eligible options and
stop at either end. `aria-activedescendant` references the highlighted option;
active options scroll into view. Enter selects only that available option.
Escape dismisses the list without changing an existing mapping; Tab dismisses
and continues to the next form control. Options remain pointer selectable but
are not separate Tab stops. IME composition retains its normal keyboard input.

Changing text clears the old mapping under the existing contract. Debouncing,
in-flight or failed searches suppress stale options and active descendants;
loading is announced as status and failure remains an alert. Keyboard selection
stages a mapping only: current-cost preview, Install, then reviewed Estimate Add
retain their existing gates. Selecting a starter recipe opens the dedicated
"Resolve required assembly mapping" screen, which renders the same pickers plus
a "Before you continue" checklist and the explicit "Resolve Cost item mappings"
and "Keep draft unchanged" actions; Install then Add remain separate. Tests in
`tests/components/starter-mapping-keyboard.spec.ts` mount the real production
picker/assessment with synthetic transport and a native Input fixture. This
component evidence is separate from full-app authenticated certification.

Install both root and Web dependencies (`npm ci` and `npm --prefix web ci`) and
Chromium (`npx playwright install chromium`), then run
`npx playwright test --config playwright.components.config.ts`. This hermetic
suite is separate from `tests/playwright` and its authenticated evidence
workflow, which installs root dependencies only. TypeScript/React fixture
dependencies load inside test execution, so listing either suite does not
require Web dependencies.

### Failed finalization focus recovery (responsive Review)

In the shared Scope / Items / Price / Review frontend, a failed finalize request retains the saved estimate and renders a focused `role="alert"` above the Retry finalization action. The focus handler only acts on a visible error notice and scrolls it toward the center so the fixed mobile action and Control Dock do not cover it. It uses the existing server-finalize mutation and does not imply proposal creation or saved pricing changes on failure. The previous standalone recovery PR #751 was closed unmerged; this is a reduced, current-main implementation for the single responsive Review surface. Source assertions are not hosted authenticated evidence.

### Review readiness checklist (DES-10-F2)

The Review stage carries a persisted readiness checklist that gates `Finalize estimate`, per Figma 378:443 / 287:240. Two attestations, both stored as nullable timestamps on the estimate (`exclusions_reviewed_at`, `price_sources_reviewed_at`, additive migration `20261123120000_add_estimate_review_checklist`):

- **Exclusions reviewed** — the estimator confirmed the exclusions that will appear on the customer proposal have been reviewed. Exclusions themselves live on the proposal form ("Exclusions override"); the estimate carries only the attestation.
- **Price sources reviewed** — the estimator confirmed each line's Costbook price source (source name / region / freshness shown in the Items-stage cost preview) was reviewed before adding.

Each toggle PATCHes the estimate through the existing draft-update path (`exclusionsReviewed` / `priceSourcesReviewed` booleans on `PATCH /api/v1/estimates/:id`); the checked state renders from the stored timestamps, so a completed checklist survives a reload. Each attestation saves independently through its own mutation (beta item #13, Dec 1, 2026): the two boxes shared one mutation and both were disabled while either save was pending, so a fast tap on the second box while the first save was still in flight was silently swallowed and the box looked unsaved until a reload. Each box is now disabled only while its own save is pending, with a per-item "Saving…" status. Since issue #1392 (Dec 11, 2026) the tick also writes into the estimate query cache optimistically, per field (`web/src/lib/estimate-builder-save-state.ts`), so the box and the Finalize gate reflect the tap immediately instead of after the PATCH plus a follow-up GET; the PATCH response confirms that field's stored timestamp and a failed save rolls that field back to the server value without disturbing the other box. The backend finalize gate is unchanged and authoritative. The same fix gives line adds a stable per-intent idempotency key: catalog and custom adds keep one `sourceKey` across double-clicks and retries until success (the catalog add previously minted a fresh key per click and the custom add sent none), so the backend `(estimateId, sourceKey)` dedupe prevents duplicate lines on slow saves; the intent clears on success so an identical intentional add is a new line. Regression coverage: `tests/components/estimate-finalize-checklist.spec.ts` (real builder, synthetic transport, 390px phone). `Finalize estimate` stays disabled until both items are checked, and `EstimateEngineService.finalize()` enforces the same preconditions server-side (409 otherwise), so a direct API call cannot finalize an unreviewed estimate. There is no line-count gate: decision 22-B (Billy's word 2026-11-23) allows finalizing a $0 estimate, so the checklist attestation is the gate, not the line count. Duplicating an estimate starts with null flags — a new draft must be re-reviewed. Figma checklist item 01 (reconcile the $1,670 difference) is intentionally omitted: it is resolved as fixture data by DES-10-F4 (Billy's decision 2026-11-24: the $1,670 is Figma sample data — the Price frame itself says the provenance is "not recorded in this fixture" — so no imported-draft concept exists and none will be built; the engine total for the Figma deck lines is pinned at $7,367 by `app/tests/estimate-engine.fixture-reconciliation.test.ts`). Item 02 (review the footing assumption) is rendered as a non-gating status row above the checklist (`FootingAssumptionReview`): its state derives from the persisted DES-10-F1 clarification answer, and it does not affect the finalize gate — making it gating needs a founder decision.



### Responsive four-stage workflow (2026-10-16 implementation)

Canonical Figma Desktop Scope/Items/Price/Review `378:440–443` and mobile tracker `381:801` define the same sequence at all widths. Following merged mobile semantics PR #754, the responsive stage branch reuses one existing scope editor, Items picker/edit/delete list, Price panel and internal Review surface. Desktop pairs the active workspace with contextual Athena; mobile keeps the contextual rail in Scope and retains actions above the dock. Desktop stage actions are inline. The existing ordered native buttons expose aria-current="step", Tab/Enter/Space and visible focus at every width.

Inactive stage forms remain mounted/hidden to preserve unfinished item edits, selections and pricing fields during navigation and viewport changes. The Items search shortcut is inactive outside Items. Dirty scope saves still await acknowledgment before leaving Scope, and failure preserves text. All saved prices, provenance, explicit reviewed Add, draft-only mutations and finalize-before-proposal contracts remain unchanged. The contextual rail displays the real saved total; it never adds scripted reconciliation amounts or verification claims.

The opt-in `tests/playwright/estimate-stage-navigation.spec.ts` uses `TRADEOS_ESTIMATE_STAGE_PATH` (relative sanitized draft route) and optional `TRADEOS_ESTIMATE_STAGE_STATE`, under the existing non-production target guard. Project PATCH responses are intercepted for failure/retry, so the test does not persist scope. Its four-width matrix checks keyboard progression, pending/failure/retry, retained pricing inputs, breakpoint continuity and overflow. Synthetic local fixture execution proves frontend behavior only; signed-in persistence, tenant denial and complete design parity require separate governed evidence.

### Saved item columns and edit labels (2026-10-17 UTC)

Canonical Desktop Items `378:441` defines aligned saved item, quantity, unit amount and line amount columns. At 1024px and above, shared tracks align the headers and saved values; smaller screens retain the quantity × unit-cost summary and line cost with 44px edit/remove controls. The UI labels these internal fields Unit cost / Line cost and directs customer pricing review to Price. It renders the saved lineCost without recalculating it. Source/type/tax badges and existing edit/remove behavior remain intact.

All six line-editor fields have visible associated labels and unique IDs. Numeric cost presence, mutation payload, pending/error retention and draft-only gates remain unchanged. Read-only named metric groups require form-specific automation to target the Unit cost spinbutton. The opt-in `estimate-item-layout.spec.ts` refuses all writes and checks actual response values, desktop alignment, visible labels, keyboard Cancel, mobile hit targets and overflow at 390/768/1024/1440. Synthetic local browser execution is UI evidence, not authenticated persistence or full-design certification.

### Explicit cost when editing saved items (2026-10-17 UTC)

`EditableLineItem` requires an entered Unit cost before Save and repeats the presence check in its existing mutation handler. A blank string is never substituted for zero. Explicit numeric 0 remains valid; all other validation, draft-only authorization, PATCH payloads and Estimate Engine calculations stay authoritative. Per-editor help IDs describe the required field; failed saves are announced as alerts and preserve the draft for retry or Cancel.

The opt-in `tests/playwright/estimate-item-edit-cost.spec.ts` shares the sanitized draft route/state variables and nonproduction host guard. Its four-width matrix intercepts every write and verifies blank-input blocking, explicit-zero/original-cost payloads, pending and repeated failure recovery, retained text, Cancel and overflow. Local synthetic execution does not certify authenticated persistence or tenant isolation.

### Progressive item entry (2026-10-17 UTC)

Canonical Desktop Items `378:441` places saved rows below Add assembly / Costbook / Custom item actions. The Items picker now starts closed and exposes the existing forms through native disclosure buttons (`aria-expanded` / `aria-controls`, minimum 44px targets). Opening focuses search or custom description; closing retains draft fields and the same catalog selection. Switching catalog type clears that type-specific selection/query and filters the existing source kinds, rather than building a second search/write integration. The query cache includes the selected source kind; Cost Items calls only its search endpoint, while assemblies calls installed/starter endpoints. A slow unrelated catalog cannot block the chosen source. Loading is announced separately from an empty result. The existing active-Items shortcut opens catalog search. Blank custom Unit cost is required rather than coerced to zero; an explicitly entered 0 remains valid. The Add control and handler both enforce presence, with field guidance. Custom failure remains visible and retains input; explicit source-cost preview, starter mappings/install and separate Estimate Add are preserved.

`tests/playwright/estimate-item-entry.spec.ts` is opt-in with the same sanitized route/state variables as stage navigation. It intercepts every non-GET proxy request and provides labeled synthetic catalog reads. Its four-width behavioral matrix is frontend interaction evidence, not live supplier, authenticated persistence, or tenant-isolation certification.

### Organization pricing defaults (walkthrough P2, 2026-12-09)

Settings > Pricing already stored org defaults — `Organization.defaultLaborRate` / `defaultMarkupPercent` columns (written by `OrganizationSettingsService.updateSettings` from the `laborRate` / `markupPercent` fields) plus `costRegion` in the settings JSON — but nothing consumed them, so the $40/hr rate from the Dec 9 staging walkthrough lived nowhere in the app and had to be re-entered per line. The defaults are now applied as starting points, never locks:

- **Fresh estimates start at 0% markup**- **Lead context carry-over** (local unpushed slice 2026-12-26): `EstimateEngineService.create()` attaches `leadContext` (budget/timeline/source/qualifiedAt/scope + latest captured Site Visit) to the create response and the estimate workspace renders it as estimator context; nothing is auto-converted into priced lines and pricing semantics are unchanged.
- **Fresh estimates start at 0% markup** (owner decision Dec 11, 2026, issue #1395, superseding the Dec 9 seeding behavior): `EstimateEngineService.create()` sets `profitPct` 0 and never seeds the org's default markup percent silently. Duplicates/revisions retain the source estimate's markup (`duplicateFromVersion` copies `profitPct`) — the 0% start applies to fresh creation only. While a draft sits at 0% markup with no target margin, the builder prompts the user to set markup explicitly, offering the Settings > Pricing default as a one-tap value (`web/src/lib/estimate-markup-prompt.ts`); the prompt is dismissible and never blocks drafting. Markup value and dollar effect are shown in the builder summary strip, the Price stage pricing panel, and the Review totals. Existing estimates are unchanged; `defaultMarkupPercent` remains the suggested/prompt value.
- **Custom labor lines** may omit `unitCost` (`POST /api/v1/estimates/:id/line-items`) when the line's unit is hourly (HR/hour/hours): the service resolves the org's default labor rate and stores it on the line itself, so the line stays individually editable afterwards. With no default configured the request fails with a clear 400 naming Settings > Pricing. Custom non-labor lines still require an explicit unit cost, as do labor lines measured in any non-hourly unit (SF, DAY, EA, …) — the default is a per-hour rate with no production-rate conversion for other units. Catalog/assembly lines are unchanged. A stored default that is negative is treated as unset at apply time; saving a negative labor rate or markup in Settings > Pricing is rejected with a 400.
- **Builder prefill:** the custom-item form fetches the org settings and prefills a fresh hourly labor line's unit cost with the default rate, with help text naming the source; clearing the field leaves it blank and the submit omits `unitCost` so the backend default applies. A deliberately cleared field is not refilled. Non-hourly labor lines are never prefilled and keep Add disabled until a cost is entered.
- **Region** has no line-level consumer, so the stored region default is intentionally not resolved by the estimate engine; it remains a Settings display value only. No migration: the columns already existed.

Regression coverage: `app/tests/estimate-engine.service.test.ts` (default labor rate applied, 400 with no default, non-labor still requires a cost, explicit cost wins over the default, new estimates start at 0% markup even with an org default configured, zero markup with no default, non-hourly labor line still requires a cost, negative stored labor rate treated as unset, creation starts at 0% with a negative stored markup default; the prompt parser rejecting a negative default as a one-tap value is covered in `web/src/lib/estimate-markup-prompt.test.ts`).

### Explicit Costbook review before Estimate Add (2026-10-15 implementation slice)

The existing Items picker now separates keyboard search selection from a persisted line write. Search Enter selects the active result for review; only the visible Add control performs an Estimate Engine line-item POST. Selected organization Cost Items and installed Assemblies require a resolved, finite, nonnegative read-only current-unit-cost preview before Add is enabled. Failed/loading previews keep Add disabled and show an actionable state instead of inventing a cost. Quantities must be positive; starter recipes still require complete compatible mappings, resolved cost preview, explicit tenant-scoped installation, and a separate explicit Estimate Add. Costbook previews are advisory and may change; persisted Estimate snapshots remain owned by the Estimate Engine. Custom lines still follow the existing explicit input and save path.

These are frontend safety/interaction gates, not a new server-side pricing rule. No source price is silently refreshed on existing Estimate lines and no unsupported live supplier or provenance guarantee is implied. Authenticated responsive browser and persisted snapshot evidence remain release-certification requirements.


The same staged estimate flow remains available across mobile and desktop; only its supporting rail and action positioning change at `lg`.

- `/projects/[id]/estimates/[estimateId]`
- `/projects/[id]/estimates/compare`
- `/projects/[id]/estimates/[estimateId]/assist`

## Tests

- `app/tests/estimate-engine.service.test.ts`
- `app/tests/estimate-engine.formulas.test.ts`
- `app/tests/estimate-costbook-snapshot.test.ts`
- `app/tests/athena-tools.estimator.create-estimate.contracts.test.ts`
- `app/tests/athena-tools.estimator.update-estimate.contracts.test.ts`
- `app/tests/athena-tools.estimator.analyze-estimate.contracts.test.ts`
- `app/tests/athena-tools.estimator.compare-estimates.contracts.test.ts`
- `app/tests/estimate-engine.queue.test.ts`, `app/tests/estimate-engine.controller.queue.test.ts` — organization work-queue filters, pagination, and authorization
- `app/tests/estimate-engine.queue.explicit-select.test.ts` — #1093 regression: the queue read succeeds against a database lacking the review-checklist columns and requests exactly the columns the queue item consumes
- `app/tests/rls.integration.ts` (`organization work-queue reads` describe block) — live tenant isolation for the queue read
- `app/tests/rls.integration.ts` (S040 core service boundary case) — same-org CRM/estimate/invoice/job access, cross-org 404 denial, and denied-estimate-write immutability

## Implementation notes

- A12 (`app/modules/athena-tools/estimator/*`): four Athena tools (`estimator.create-estimate`, `estimator.update-estimate`, `estimator.analyze-estimate`, `estimator.compare-estimates`) call `EstimateEngineService` directly, never Prisma. `EstimateEngineService.create()` now publishes the canonical `EstimateStarted` A8 event and `finalize()` publishes `EstimateCompleted`, both after the mutation commits and both non-blocking on publish failure (same posture as `ProposalsService.send()`'s existing `ProposalSent` publish). Both methods' return types gained an additive, optional `athenaEvent?: { type, id }` field so a calling Athena tool can wrap the real published event with `eventRef()` - existing callers (the estimate controller) are unaffected. A new read-only `EstimateEngineService.compareEstimates(baseEstimateId, candidateEstimateId, orgId?)` method computes a cost/price/margin/line-item-count delta between two estimates; this is distinct from the existing UI-only `web/src/lib/estimate-compare.ts` comparison helper behind `/projects/[id]/estimates/compare`. See `docs/athena/roadmap/A12-business-tool-rollout-implementation-plan.md` for the full tool catalog and permission mapping.
- `EstimateEngineService` now imports the shared `round2()` helper from `estimate-engine/formulas.ts` instead of defining a duplicate private copy (cleanup only; no change to pricing behavior)
- Estimate mutation locking binds both estimate and authenticated organization identifiers as UUIDs before the parent-row lock, preserving the existing draft-only and tenant-scoped behavior without changing any route or DTO contract. S040 live RLS coverage proves same-org success, cross-org 404 denial, and no mutation after a denied update.
- `EstimateLineItem.sourceKey` is optional and is used for backend-generated idempotency/replay protection on reviewed structured-AI apply calls. Manual line-item creation remains unrestricted by source key.
- `EstimateEngineService.removeLineItem(lineItemId, orgId)` resolves the target line item's estimate by `lineItemId` alone (plus org scope and the existing draft-only check); it does not separately validate against the `:id` route param. It now returns `{ estimateId }` (was `void`) so the controller's activity-log entry is recorded against the line item's actual estimate rather than trusting the URL, which could otherwise misattribute the audit entry if a caller passed a `lineItemId` belonging to a different draft estimate. No lifecycle or authorization behavior changed — draft-only enforcement and org scoping are unchanged.

## Known limitations

- downstream commercial workflows still rely on compatibility status normalization in some paths
- Costbook pricing preview remains calculation-only; it is not a saved organization pricing-policy system
- when a tax rate is entered without any taxable line, the builder warns that the tax total will be zero; the estimate tax basis remains the marked-up taxable share
- S008 closes the prior `sent -> ready` normalization defect. `sent` now remains `sent` in API/DTO/UI normalization and is independently accepted by the organization queue filter. Historical `rejected -> declined` compatibility remains. Customer delivery, viewing, approval, expiration, and supersession workflows remain outside this bounded normalization slice.

## Deferred work

- customer-facing estimate delivery and review transitions beyond the current finalize step
- richer historical pricing comparison/reporting may build on the persisted snapshot semantics without repricing historical lines

## Last verified date

2026-08-28


## S026 ordering concurrency

Estimate line-item append allocation remains persisted through `EstimateLineItem.sortOrder`. The S026 implementation serializes next-order allocation on the organization-scoped parent Estimate row inside the existing request-aware transaction, preserving append order, pricing snapshots, source-key idempotency, and draft-only writes.


## S028 estimate deliverability

PR #338 verifies draft persistence/reload for custom and Costbook-backed lines, sections and cost types, taxable flags, deterministic overhead/tax totals, revision-safe updates, and finalized-estimate immutability. The additive migration does not rewrite existing data.

## Pre-beta handoff safeguards

The estimate builder keeps proposal creation behind finalization, surfaces an actionable empty Costbook state, announces search results with combobox/listbox semantics, and preserves partial search results when one catalog query fails. Finalization backfills an unpriced legacy proposal only when no explicit proposal price or range exists. The proposal and invoice handoff paths consume persisted customer-facing prices rather than direct costs.

## Contextual review freshness

Contextual Athena stores the project/estimate/scope snapshot associated with its response. Suggestions are actionable only for that same non-empty normalized scope while the panel is ready and no Add is pending. Scope or record changes require refreshing review; failed/loading reviews never authorize applying previous suggestions. This is a frontend freshness guard over existing authenticated API/RLS and idempotent source keys, not a new financial or permission policy.


### Responsive scope and Price/Review recovery (2026-10-16)

The existing builder owns both responsive scope editors through one parent draft/save state and a shared editor. Desktop users can now edit the same Project `simpleScope` used by contextual Athena. Save success binds to the submitted value rather than the latest render. Failed saves retain input; finalized estimates stay read-only. No browser-local draft persistence is claimed.

The Price breakdown groups saved `lineCost` snapshots by persisted cost type and does not multiply current source costs, apply markup, or alter server totals. Invalid amounts display Unavailable. Mobile Review labels direct costs and margin as internal, then links to the separate proposal form after backend finalization. Finalization failures expose retry; uncertain deletion exposes refresh before another attempt. Supplier quotes, Estimate snapshots and lifecycle permissions are unchanged.


### Costbook/assembly picker control targets (2026-10-23)

Search, Section and Quantity have 44px phone/tablet targets and 32px
laptop/desktop text inputs. Add, Clear, native Costbook cost type and the
Taxable label retain at least 44px targets. These overrides are scoped to the
existing catalog picker and do not change global primitives, source cost
review, keyboard selection, payloads, or authoritative server snapshots.
The four-width production-component browser matrix in
`tests/components/catalog-item-controls.spec.ts` checks target geometry, native
Tab progression, Arrow/Enter selection, failed-preview gating, Clear retention,
invalid quantity, retained Add errors, retry and confirmed-success reset.
Only transport is synthetic; full-app authenticated and reload evidence is
separate. Run with `npx playwright test --config playwright.components.config.ts`.

## Customer materials shopping checklist (proposed branch, 2026-11-13)

Placement (Billy, 2026-12-25): the panel renders inside the estimate builder's **Items** and **Review** stages only — not above the builder — so the Scope→Items→Price→Review stage track stays at the top of the page. On an authenticated estimate workspace, the **Customer materials checklist** panel reads the existing organization-scoped saved Estimate detail. It projects only individual `costType=material` lines into a quantity/unit/description/section preview and offers **Preview PDF** and **Download PDF**. The API GET `/api/v1/estimates/:id/materials/pdf` uses the existing `crm.read` permission and organization-scoped Estimate and Project reads, and streams `application/pdf` through the authenticated `/api/documents/*` binary proxy. `?disposition=inline` previews instead of downloading.

No cost, unit price, line cost, margin, markup or estimate sell total is passed into the PDF renderer. A description that already contains a dollar-denominated amount is redacted. An estimate with no explicit material lines returns 409. Invalid material quantities also return 409. Assembly lines are **not** expanded: a top-level assembly may combine labor and materials and cannot be treated as a purchasable quantity. Such lines are counted for a printed warning and must be reviewed separately. The list is an unpriced purchasing aid, not a verified takeoff, supplier quote, purchase order or automatic customer communication.

This is additive and read-only: no schema, Estimate pricing calculation, status, finalization, proposal, customer portal, or purchase/payment behavior changes. Repository/CI evidence and authenticated nonproduction review remain distinct from release acceptance.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

PDF rendering loads pdfkit lazily at render time (`app/modules/documents/pdfkit-loader.ts`, cached dynamic import; #1440 follow-up). No route, contract, lifecycle, or presentation change: a broken pdfkit/fontkit upgrade would fail only PDF endpoints instead of API cold start. pdfkit remains pinned at 0.20.2 and Dependabot ignores pdfkit `>0.20.2`.

## S081 organization pricing policy

The estimate builder's markup prompt now sources its one-tap suggestion
from the governing organization pricing policy when one exists
(`GET /api/v1/settings/pricing-policy`), falling back to the legacy
Settings > Pricing default exactly as before when none governs. The Dec
11 2026 decision is unchanged: fresh estimates start at 0% markup, the
prompt is dismissible and never blocks drafting, and nothing
auto-applies. Applying a policy suggestion
(`POST /api/v1/estimates/:id/pricing-policy/apply`) carries mode,
markup/target-margin, and overhead through `recalculate()` and snapshots
the applied policy version and values on the draft; a later policy
change never reprices existing draft or finalized estimates, and manual
pricing edits clear the snapshot. The Costbook pricing preview may seed
its inputs from the governing policy read-only and remains
calculation-only. Plan:
`docs/architecture/S081_PERSISTED_ORGANIZATION_PRICING_POLICY_PLAN.md`.

## Money-field validation and stated-total variance basis (Lane B, Dec 26 2026)

Estimate money/percent inputs are finite and column-bounded at both the
controller schema and the service layer: quantity (0, 1,000,000],
unitCost [0, 99,999,999.9999] (Decimal(12,4)), overhead/markup percent
[0, 999.99] and target margin [0, 99.99] (Decimal(5,2)), tax [0, 100],
and line/stated totals within Decimal(14,2). Non-finite (`Infinity` via
coercion), negative, or overflowing values are refused with 400 before
any write, including catalog/default-resolved unit costs. The builder's
stated-total variance uses the line-sum basis (`subtotalCost`), matching
the backend finalize gate — not `totalPrice` with overhead/markup/tax —
and the 0%-markup prompt does not fire on stated-total drafts, whose
contractor rate is the price. Manual Price edits beyond that prompt are
also gated (Dec 27 audit): introducing a new nonzero markup, target
margin, overhead, or tax layer on a stated-total draft is refused 409
in `setPricingMode`/`updateEstimate`, a pricing-policy apply is refused
on stated-total drafts, and finalize refuses a stated-total draft that
still carries such a layer even at zero variance — otherwise
`totalPrice` (the proposal price basis) exceeds the stated total while
the variance gate passes. Zeroing a layer or resending current values
stays allowed so a previously polluted draft can be repaired; the
builder Price panel mirrors the gate with an explanation instead of a
submit-time failure.
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |

Note (2026-12-29, Tier 2 batch C, held draft): assembly-backed estimate lines lock the assembly tree (assembly FOR UPDATE, components FOR SHARE, children recursively) before pricing, so the recipe snapshot and unit cost are captured from the same state and a concurrent recipe upgrade cannot interleave between them.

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

Quote-input protection (data audit, Jan 1, 2027): the price-sources review attestation is bound to a hash of the exact priced lines reviewed (`estimates.price_sources_reviewed_revision`); editing a line's cost, unit, quantity, or source after review clears the attestation on recalculate and the proposal send gate refuses until re-reviewed (legacy unbound attestations likewise refuse at send). Supplier price-update approval stamps the evidence observation date (`supplier_price_updates.observed_at`), never approval time — undated evidence approves with a NULL `lastPriceUpdate` (unverified) — and refuses 409 when the material changed since enqueue or the queued unit mismatches. Canonical price lookup refuses mixed comparison units from a single supplier when the caller named no unit. Tile-demolition contractor bags corrected to 0.11 EA/SF (5.5 lb/SF ÷ 50 lb/bag; recipe history revision 2, no silent repricing of installed recipes).

## Talk-through confidence gate (dark)

`ATHENA_ESTIMATE_CONFIDENCE_GATE_ENABLED` (default OFF, exact `"true"`)
gates `app/modules/athena-talkthrough/confidenceGate.ts`. Below five
comparable past jobs a history-backed figure is contractor-only,
reference-only under the D2 label, shows jobs used/excluded, and
presents no confident range; it never enters customer text or the
builder write plan. The contractor's rate and stated total govern.
Evidence is server-side only; no caller supplies it yet, so enabling
alone changes nothing until that slice lands and is staging-proven.

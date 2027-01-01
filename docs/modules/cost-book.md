---

## Lane F hub grouping + ABC cluster move (2026-12-27, draft stack 2)

The Costbook hub tiers its 20 routes by use: **Daily catalogs** (Cost
Items first and default — estimates consume it — then Materials, Labor,
Equipment, Assemblies), **Evidence & review** (Research Review and
Supplier Evidence queues; Codes & Permits and References sources; Price
History audit; ABC sandbox catalog labelled "no prices"), and **Catalog
administration** (Hierarchy, Pricing Preview, Import — Import no longer
duplicated in the header). Routes and backends are unchanged. The ABC
Supply sandbox cluster (connect/reauthorize, account/branch discovery,
selected-account quote, connection test, supplier workflow IDs) moved
from Settings Pricing to Costbook `#abc-supplier`; Settings keeps a status
link. ABC OAuth now returns to `/costbook`. Sandbox labelling is
preserved everywhere: nothing saves, applies, or trusts an ABC price
until #719 production approval.

## Cleanup lane 5: merged Pricing evidence queue (2026-12-27, draft on #1675)

Beyond the hub tiers, the five peer evidence surfaces merge behind one
`/costbook/evidence` entry (pages audit §8): research candidates and
supplier observations are **one review list with a source filter**
(decisions needed first; each row deep-links to its governed detail
surface for approve/reject/promote or canonical-match confirm — no new
mutation path), References + Codes & Permits are one **Sources** search
with a type filter (advanced filters remain on their pages), and Price
History is a **manager-only tab** there (gated before fetching; full
pagination remains on `/costbook/price-history`). The hub links only
Pricing evidence plus the ABC sandbox catalog. Stale/D2 labels are
preserved: material evidence past the AIE-003 D1 90-day window and
placeholder/unverified-legacy research read "unverified — reference
data, confirm before quoting"; a missing supplier price is a labelled
gap, never $0 or a substituted number. ABC stays sandbox-only with no
prices until #719 production approval. Existing evidence routes remain
reachable by deep link; their back links return to the merged queue.
status: current
owner: platform
last_verified: 2026-10-02
source_of_truth: true
related_code:
  - app/modules/cost-database
  - app/modules/labor-database
  - app/modules/material-database
  - app/modules/equipment-database
  - app/modules/assemblies-database
  - app/modules/costbook
  - app/modules/regional-supplier-evidence
  - app/modules/athena-tools/costbook
  - app/backend/controllers/costDatabase.controller.ts
  - app/backend/routes/costbook.routes.ts
  - web/src/app/(app)/costbook/page.tsx
  - web/src/app/(app)/costbook/materials/page.tsx
  - web/src/app/(app)/costbook/equipment/page.tsx
  - web/src/app/(app)/costbook/divisions/page.tsx
  - web/src/app/(app)/costbook/cost-items/page.tsx
  - web/src/components/costbook/materials-catalog.tsx
  - web/src/components/costbook/equipment-catalog.tsx
  - web/src/components/costbook/hierarchy-catalog.tsx
  - web/src/components/costbook/cost-item-catalog.tsx
  - web/src/app/(app)/costbook/research-review/page.tsx
  - web/src/components/costbook/research-review-model.ts
  - web/src/app/actions/costbook-candidates.ts
  - app/modules/costbook/knowledgeCandidateNormalizer.ts
  - app/modules/costbook/candidateMatch.ts
  - app/modules/costbook/candidateCostItemService.ts
  - app/backend/controllers/costbookCandidates.controller.ts
  - app/prisma/migrations/20260811120000_add_costbook_workspace_foundation/migration.sql
  - app/prisma/migrations/20260811130000_restrict_costbook_material_writes/migration.sql
  - app/prisma/migrations/20260811150000_restrict_costbook_equipment_writes/migration.sql
  - app/prisma/migrations/20260812120000_add_costbook_hierarchy_foundation/migration.sql
  - app/prisma/migrations/20260812173000_harden_costbook_hierarchy_rls/migration.sql
  - app/prisma/migrations/20260912120000_add_material_active_state/migration.sql
  - app/modules/admin-dashboard
  - app/prisma/migrations/20260703090000_add_search_trgm_indexes/migration.sql
  - app/backend/routes/costDatabase.routes.ts
  - app/backend/routes/laborDatabase.routes.ts
  - app/backend/routes/materialDatabase.routes.ts
  - app/backend/routes/equipmentDatabase.routes.ts
  - app/backend/routes/assembliesDatabase.routes.ts
---

# Cost Book

## Openings and appliance estimating gaps (PR #774, pending)

PR #774 extends merged parent #773 with three price-neutral, EA-denominated
scope recipes to the existing tenant-owned mapping/installation pipeline.
The combined proposed catalog is **107** templates (14 reviewed + 88 original
research + 2 kitchen + 3 openings/appliance). These templates provide neither
market prices nor unreviewed supplier substitutions:

- `openings:window-vinyl-new-construction-flanged` (CSI 08 53 13,
  NAHB 4000): one specified new-construction flanged vinyl window EA, one
  separately reviewed EA flashing/sealant kit, and an EA labor line. Does
  not substitute for retrofit insert-window work. Manufacturer context:
  JELD-WEN vinyl integral-nailing-fin installation instructions (JII001) SRC-0071; the actual selected
  product/wall system must determine flashing and fastening instructions.
- `openings:garage-door-section-steel` (CSI 08 36 13, NAHB 4000):
  one specified complete sectional steel garage door system, with qualified
  installer labor separately mapped. Spring/cable work involves dangerous
  stored energy and is **not** represented as a DIY task or generic
  unit-for-unit parts swap. Excludes opener, electrical, opening repair and
  disposal. Source: Clopay residential installation manual index SRC-0072.
- `appliances:dishwasher-built-in-existing-ready` (CSI 11 31 00,
  NAHB 5000): one model-specific dishwasher, one explicit connection kit,
  and one ready-connection installation/test Cost Item. Requires already
  compliant plumbing/electrical provision; new circuits, piping, cabinet
  modifications, removal and leak repair are **not** implied or included.
  Reference: GE model-specific dishwasher installation instructions
  SRC-0073; actual model instructions and local qualifications take
  precedence.

All three are `research` templates requiring review and full tenant-scoped
mapping. Installation is blocked if referenced source records are absent.
Neither supplier quotes nor labor productivity figures are inferred.
No schema, access policy, supplier integration, pricing snapshot or migration
is modified in this branch; authenticated staging/browser proof is pending.

## Kitchen assembly scope follow-on (PR #773)

The source-backed expansion adds **two more price-neutral kitchen research
templates** beyond the original 14 reviewed starters and 88 sourced recipes
(104 templates at merged PR #773). The recipes are not supplier
quotes or production-rate benchmarks:

- `kitchen:wall-cabinet-prefab` (CSI 12 35 30, NAHB 5000, EA):
  each specified wall cabinet, one separate per-cabinet fastening/shim allowance,
  and one reviewed per-cabinet labor Cost Item. Actual size, stud support,
  fastener instructions, fillers and additional framing remain project-specific.
  Installation scope reference: SRC-0069 (Home Depot wall cabinets).
- `kitchen:laminate-countertop-straight` (CSI 12 36 23, NAHB 5000, LF):
  one linear foot of an exact specified straight-run prefabricated laminate
  countertop and one separate LF-install labor Cost Item. It deliberately
  excludes sink/cooktop cutouts, mitered seams, backsplash, end caps and other
  complications. Reference SRC-0070 (Formica guidance on laminate cutouts and
  sealing). A priced 8-foot piece in EA is **not** compatible with the LF
  material slot until explicitly converted and priced in the tenant Costbook.

Both carry `review.status="research"`, explicit source IDs, measured units,
zero default material waste, no embedded dollar amounts, and must pass the
same `costbook.write` / tenant-scoped exact component mapping
gates as the rest of the starter workflow. Registered-source absence blocks
installation. These are limited scope recipes and are not a complete stone,
fabrication, cabinetry or electrical/plumbing estimate.

Status: PR #773 merged as `ef983efc`; authenticated deployment is unverified. No schema, RLS,
supplier pricing, Estimate Engine or production migration change.

## Research assembly activation (October 18, 2026; proposed PR)

The installed tenant-scoped Assembly model and Estimate Engine pricing remain the only
write/pricing path. In addition to the 14 reviewed TradeOS starter recipes, the
starter-catalog API now exposes all 88 sourced static `TRADEOS_ASSEMBLIES`
recipes as **research** templates. The 88 retain their original source IDs,
NAHB build phase, CSI division, material/labor/equipment component quantities,
measurement basis, assumptions, and scope exclusions. The API returns 102
browseable templates (14 reviewed starters + 88 research recipes), rather than
pre-installing, assigning costs, or creating another catalog database.

Each research component must be mapped to a distinct active, compatible Cost Item
within the requesting tenant before installation. The first declared source
unit is the recipe's quantity basis; alternate purchase units (e.g. EA vs BOX,
SF vs ROLL) are not treated as 1:1 conversions. All installed assemblies still
resolve pricing only through the canonical Costbook service and are added to
estimates only by the existing explicit Estimate line-item action.

No researched recipe references a missing source record as of 2026-12-18:
SRC-0041–SRC-0048 were registered 2026-11-21 (DEV-23 / issue #518 S1),
SRC-0050 registered 2026-12-18 as the NKBA Kitchen Planning Guidelines Billy
confirmed, and the SRC-0049 citation dropped at Billy's direction (that recipe
cites SRC-0001/0002/0003 only). The fail-closed guard remains: any future
recipe with `blockingReasons` is visible in the catalog/Estimate setup UI and
the install API rejects it before any database write. Remaining research recipes still require local scope, labor, material,
and production review before real quoting. The new browser includes NAHB
1000–5000 phase facets alongside legacy residential work groups and CSI.

This change does **not** verify hosted staging, apply any database migrations,
populate missing source records, or constitute production pricing evidence.

### Bulk mapping reuse (DEV-17 S9, issue #518)

An estimator who has already installed a related recipe can reuse that
install's mapping for another template instead of mapping every slot by
hand. `GET /api/v1/costbook/assemblies/starter-catalog/:templateId/mapping-suggestions?sourceAssemblyId=<id>`
(requires `costbook.read`; mirrored under `/api/v1/assemblies/...`) returns
one suggestion per target slot: the first source item, in source-item order,
that passes the same per-slot unit/kind compatibility check the install
path enforces. A Cost Item is suggested for at most one slot — the install
distinctness rule — and slots with no compatible source item come back
unmapped with a reason. The source assembly is resolved org-scoped (404
outside the caller's org); inactive items, child-assembly items, and
foreign-tenant Cost Items are never suggested. Suggestions are read-only:
the estimator reviews them in the starter-catalog UI (which fills only
slots not already mapped by hand) and installs through the unchanged
install contract, which re-validates every mapping. No migration, no
install-path change, no new pricing.
## Measurement contracts (issue #518 S8, 2026-11-23)

Measurement used to live only as free-text `measurementBasis` strings, the five
template output units (CY/EA/LF/SF/SQ), and the `allowance` Cost Item kind.
`app/modules/assemblies-database/measurement.ts` now formalizes it:

- **Families.** Five takeoff families — area, linear, count, volume, allowance —
  plus two component-rate families the data proves exist: mass (TON, LB — bulk
  quantities priced by weight) and time (HR, DAY — labor/equipment production
  rates; 95 research components are HR-denominated). Every catalog unit
  classifies into exactly one family; time and mass are never takeoff inputs.
- **Conversions.** Exactly one conversion family is defined: area (1 SQ = 100 SF,
  1 SY = 9 SF). No other cross-unit conversion exists in the contract — CY to
  GAL, EA to BOX, or LF to BF requires an explicit estimator-supplied factor,
  never a silent 1:1 substitute.
- **Template assessment.** `assessTemplateMeasurement` validates each template:
  non-empty measurement basis; output unit one of the five; SQ outputs state the
  100-SF definition; every component has a finite positive quantity, a
  normalizing first compatible unit, and a non-empty kind list; allowance
  components are LS-denominated and exactly 1 per assembly unit. The assessment
  runs on all 107 catalog templates and holds on every one; failures are added
  to `blockingReasons`, so a contract-breaking recipe fails closed at install
  (HTTP 422) the same way a missing source does.
- **Takeoff derivation.** `deriveAssemblyQuantity` is the pure half of the
  takeoff connection: given an installed assembly and a takeoff quantity, it
  derives the assembly quantity (same-family only, area conversion recorded,
  rounded to 4 decimals) or rejects with reasons. Unverified takeoffs are
  rejected — verification is what makes a takeoff "verified." It persists
  nothing and writes no estimate lines: there is no takeoff record to read from
  yet (S065, the quantity-takeoff MVP, is still PLANNED) and `EstimateLineItem`
  has no takeoff fields (S4). The follow-up slice (S8b, gated on S065 + S4)
  wires this derivation to persisted, versioned takeoff records and estimate
  lines. No second pricing engine is created and no price is embedded here.

## Estimate Items assembly picker

S064 extends the existing Estimate Items picker without creating a parallel estimator. Installed tenant assemblies are searched through the existing assembly search contract, previewed with the existing current-unit-cost and recipe-item endpoints, and added only through the canonical Estimate Engine line-item mutation. The preview is advisory: it shows stored cost/component evidence, D1/D2 freshness label with price date, and selected-quantity job cost, while the Estimate Engine owns the persisted pricing snapshot/source identity. Unpriced items/assemblies (no priced component, incl. subcontractor-only) show an unpriced warning and cannot be added at $0/incomplete price (DATA-1, 2027-01-01); an explicitly recorded $0 component is priced.

The picker also searches the reviewed TradeOS starter catalog. A starter recipe that is not installed is shown as **Setup required** with its mapping slots and catalog review metadata; it is not assigned an invented price and cannot be added as an Estimate line. The contractor can map every recipe slot inline to an active compatible Costbook item, with duplicate and incompatible mappings rejected before install. Once mapping is complete, the picker resolves the same read-only Cost Item unit-cost preview used by the Costbook catalog, installs through the existing tenant-scoped starter-catalog contract, converts the selection to the installed organization assembly, and still requires a separate explicit Estimate **Add**.

## Knowledge Engine reference fallback (December 1, 2026; beta item #5)

On a fresh organization the Costbook tables are empty, so Costbook search used to return nothing even though the Athena Review page counts 293 assemblies and 1,795 cost items. Those counts come from the vendored Knowledge Engine dataset (`packages/knowledge-engine/exports/json/costbook.json` plus `assembly-index.json`), not from organization rows. Costbook search and the Cost Items / Assemblies catalog pages now fall back to that dataset: when the organization has fewer than 50 matching search rows, the remainder is filled from the vendored snapshot; a bare text search on a catalog page that matches zero organization rows returns the reference rows as the page. Blank queries and filtered views (subcategory, component type, inactive-only, template-only) never fall back.

Reference rows are shared reference data, not tenant data: they carry `source: "knowledge-reference"`, `orgId: null`, `provenanceStatus: "unverified-legacy"` (the 2026-09-08 audit found the canonical items carry no item-level source trail), and a synthetic `knowledge:` id. Only cost-item reference rows also carry `referenceUnitCost` — the corpus total unit cost when finite and positive, otherwise null; assembly reference rows do not carry that field. No price is invented. Organization rows always sort first and a reference row whose name duplicates an organization row is never shown twice. Catalog-page reference results are paginated like org rows (full match total, continuation cursor) and honor the requested catalog sort; the typeahead search fills the remainder from a full page of reference candidates so name-dedup cannot silently under-return.

Reference rows are read-only everywhere they surface: the Costbook browse tables show a **Reference** badge and hide Edit/Deactivate; assembly reference rows cannot be opened or installed; the Estimate builder shows them as **Reference** and blocks Add with an explicit "import it into your Costbook first" message; recipe mapping and AI Estimate Assist target search exclude them, because both need a real organization CostItem id. Importing a reference row into the organization catalog stays with the existing research-review flow — this change adds no new import path and writes no CostItem rows. Tenant isolation is preserved: the fallback only ever returns the shared vendored dataset, never another organization's rows.

## Assembly starter browse facets (October 2026)

The residential starter browser filters the full, static, reviewed recipe
payload by NAHB work group, CSI division, trade, output unit, installation
status, and free-text search at once. Distinct dropdown choices come from the
returned recipes, and installed status is based on the tenant's **complete
active Assembly-code list** rather than just the current Assembly page.
Changing any filter clears prior recipe Cost Item mappings and preview to avoid
accidental cross-recipe reuse; the UI shows explicit empty and reset states.
All filters are read-only; server-side tenant, compatibility, complete-mapping,
price, and install permission checks are unchanged.

## Purpose

Provide the tenant-scoped estimating catalog: divisions, categories, subcategories, cost items, labor rates, materials, equipment rates, and assemblies.

The unified Costbook boundary covers the workspace summary, materials, labor rates, equipment, hierarchy management, CostItem management, and Assembly management while reusing the original catalog tables and services. Assemblies can be managed and composed through the canonical Costbook namespace without introducing a second Assembly model or pricing engine. The existing Estimate Engine remains the Costbook consumption path: persisted CostItem/Assembly IDs provide provenance and persisted `unitCost`/`lineCost` values are historical pricing snapshots. Practical pricing preview reuses the shared Estimate formulas, and the price-history read model keeps `MaterialPriceAudit` catalog changes distinct from Estimate snapshots. Supplier synchronization reuses the existing proposal/review/audit workflow and never auto-applies feed prices.

Athena A12 also exposes three read-only Costbook Intelligence tools under `app/modules/athena-tools/costbook`: catalog lookup, margin analysis, and price recommendation. They are thin wrappers over `CostDatabaseService`, `AssembliesDatabaseService`, and the shared Estimate formula helpers. They do not reach Prisma directly, do not expose write-capable Costbook service methods, and do not mutate CostItem, Material, Assembly, pricing-policy, or supplier data. Athena Costbook mutation remains outside the landed architecture.

## Source code locations

- `app/modules/cost-database/*`
- `app/modules/labor-database/*`
- `app/modules/material-database/*`
- `app/modules/equipment-database/*`
- `app/modules/assemblies-database/*`
- `app/modules/costbook/*`
- `app/modules/athena-tools/costbook/*` for read-only Athena Costbook Intelligence adapters

## Core models

- `Division`
- `Category`
- `Subcategory`
- `CostItem`
- `LaborRate`
- `Material`
- `Equipment`
- `Assembly`
- `AssemblyItem`
- `CostbookWorkspace`
- `CostbookWorkspaceEvent`
- `CostbookResearchCandidate` (Stage 6 research-candidate review queue; see below)

## Routes

Legacy compatibility route groups were removed in the Dec 27, 2026
backend-deletions audit (held draft PR #1708) after zero-caller
verification across web, api, tests, and open drafts. The only legacy
aliases kept are the caller-backed `GET /api/v1/cost-database/cost-items/search`
and the `/api/v1/assemblies/*` subset (search, starter-catalog + install,
list/create, unit-cost, items read/add). `/api/v1/labor-rates/*`,
`/api/v1/materials/*`, and `/api/v1/equipment/*` no longer exist; use the
canonical Costbook routes below.

Unified Costbook routes include:

- `/api/v1/costbook/workspace`
- `/api/v1/costbook/materials`
- `/api/v1/costbook/materials/:id`
- `/api/v1/costbook/labor-rates`
- `/api/v1/costbook/labor-rates/:id`
- `/api/v1/costbook/equipment`
- `/api/v1/costbook/equipment/:id`
- `/api/v1/costbook/divisions`
- `/api/v1/costbook/divisions/:id`
- `/api/v1/costbook/codes/jurisdiction`
- `/api/v1/costbook/codes/estimates/:estimateId/hints`
- `/api/v1/costbook/codes/assessments`
- `/api/v1/costbook/codes/assessments/:id/sign-off`
- `/api/v1/costbook/categories`
- `/api/v1/costbook/categories/:id`
- `/api/v1/costbook/subcategories`
- `/api/v1/costbook/subcategories/:id`
- `/api/v1/costbook/cost-items`
- `/api/v1/costbook/cost-items/search`
- `/api/v1/costbook/cost-items/:id`
- `/api/v1/costbook/cost-items/:id/unit-cost`
- `/api/v1/costbook/assemblies`
- `/api/v1/costbook/assemblies/search`
- `/api/v1/costbook/assemblies/templates`
- `/api/v1/costbook/assemblies/starter-catalog`
- `/api/v1/costbook/assemblies/starter-catalog/:templateId/mapping-suggestions`
- `/api/v1/costbook/assemblies/starter-catalog/install`
- `/api/v1/costbook/assemblies/:id`
- `/api/v1/costbook/assemblies/:id/unit-cost`
- `/api/v1/costbook/assemblies/:id/items`
- `/api/v1/costbook/pricing/preview`
- `/api/v1/costbook/pricing/resolve`
- `/api/v1/costbook/supplier-evidence/products/:id/canonical-match`
- `/api/v1/costbook/price-history`
- `/api/v1/costbook/candidates`
- `/api/v1/costbook/candidates/:id`
- `/api/v1/costbook/candidates/:id/review`
- `/api/v1/costbook/candidates/:id/promote`

Codes & Permits jurisdiction matching and job assessments (issue #946, TODO 4, proposed): the pure matcher resolves governing jurisdictions from reviewed records and fails closed to `needs_verification` — it never infers a setback, footing size, wiring method, or permit fee. `codes_job_assessment` is tenant-scoped under forced RLS with owner sign-off. Estimate Scope/Review hints are read-only and financially inert (`financialEffect: "none"`). See `docs/architecture/COSTBOOK_CODES_JURISDICTION_MATCHING.md`.

`GET /api/v1/costbook/workspace` is a read-only workspace summary. It requires `costbook.read`, returns Costbook permission flags for the authenticated role, and returns organization-scoped counts for existing catalog records.

All canonical Costbook collection reads use `{ items, total, nextCursor }`.
`limit` defaults to 25 and is capped at 100; `cursor`, `q`, an allowlisted
`sort`, and `order` are shared query fields. Cursors are opaque, deterministic
keyset tokens bound to organization, filters, search, and ordering. Totals are
computed before the cursor predicate. Resource-specific filters are validated
by each controller and remain organization-scoped; caller-supplied `orgId` is
never accepted. Typeahead compatibility routes under CostItem and Assembly
`/search` intentionally retain bounded plain arrays for existing AI/estimate
consumers.

### Materials

- `GET /api/v1/costbook/materials` and `GET /api/v1/costbook/materials/:id` require `costbook.read`; the list route accepts an `active` filter.
- `POST /api/v1/costbook/materials` and `PATCH /api/v1/costbook/materials/:id` require `costbook.write`; a PATCH that includes `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/materials/:id` requires `costbook.manage` and soft-deactivates the row (sets `isActive: false`) so historical CostItem/Estimate references are preserved.
- Material request bodies are strict and do not accept caller-supplied organization IDs.
- Unit-cost changes use the existing material price-audit behavior.

The material DTO includes `id`, `organizationId`, `sku`, `name`, `unitOfMeasure`, `unitCost`, `wasteFactorPct`, `supplierId`, `supplierName`, `omniclass23`, `unspsc`, `lastPriceUpdate`, `isActive`, `createdAt`, and `updatedAt`. The existing `materials` table is reused; no duplicate table exists. Classification codes are optional on write (`unspsc` must be an 8-digit commodity code when supplied) and are assigned progressively per canonical material — verified codes only, never invented.

### Labor rates

- `GET /api/v1/costbook/labor-rates` and `GET /api/v1/costbook/labor-rates/:id` require `costbook.read`.
- `POST` and `PATCH` require `costbook.write`.
- `DELETE /api/v1/costbook/labor-rates/:id` requires `costbook.manage` and soft-deactivates by setting `active=false`.

The unified labor-rate shape uses `role`, optional `description`, `hourlyCost`, `billRate`, and `active` while retaining compatibility fields required by legacy pricing code.

### Equipment

- `GET /api/v1/costbook/equipment` and `GET /api/v1/costbook/equipment/:id` require `costbook.read`.
- `POST` and `PATCH` require `costbook.write`.
- `DELETE` requires `costbook.manage`.
- The existing organization-scoped `equipment` table is reused; hourly cost remains derived from ownership plus operating cost.

### Hierarchy

- `GET /api/v1/costbook/divisions`, `GET /api/v1/costbook/categories?divisionId=`, and `GET /api/v1/costbook/subcategories?categoryId=` require `costbook.read` and list organization-scoped DTOs.
- `GET .../:id` requires `costbook.read` and returns 404 for missing or cross-organization IDs.
- `POST` requires `costbook.write`; category/subcategory parent IDs are validated against the authenticated organization.
- Ordinary `PATCH .../:id` fields require `costbook.write`; any PATCH carrying `isActive` additionally requires `costbook.manage`.
- `DELETE .../:id` requires `costbook.manage` and soft-deactivates the row.
- Parent-derived RLS and active-parent/active-child integrity remain enforced by the merged hierarchy hardening migration.

### Cost items

The first-class Costbook CostItem surface reuses `CostDatabaseService` and the existing `CostItem` model; the legacy `/api/v1/cost-database/cost-items/*` endpoints remain compatibility aliases over the same implementation.

- `GET /api/v1/costbook/cost-items` requires `costbook.read` and returns a paginated organization-scoped CostItem catalog; `q`, `active`, `subcategoryId`, and supported component-type filters execute server-side, with safe `code`, `name`, `createdAt`, and `updatedAt` sorting.
- `GET /api/v1/costbook/cost-items/search` requires `costbook.read` and uses the same active organization-scoped search. S094 (2026-12-24): both search aliases mount before `databaseSession`; `CostDatabaseService.searchOrgCostItems` (DTO-fields-only select) runs in a short RLS transaction from the validated actor and `withReferenceResults` merges shared reference rows after commit, so reference-search CPU and serialization hold no pooled connection under concurrency. Internal `search()` callers keep the previous combined behavior.
- `GET /api/v1/costbook/cost-items/:id` requires `costbook.read` and returns 404 for missing/cross-organization IDs.
- `GET /api/v1/costbook/cost-items/:id/unit-cost` requires `costbook.read`; optional `quantity` and same-organization `regionId` feed the existing relationship-derived labor/material/equipment calculation.
- `POST /api/v1/costbook/cost-items` requires `costbook.write`.
- `PATCH /api/v1/costbook/cost-items/:id` requires `costbook.write`; a PATCH that includes `isActive` additionally requires `costbook.manage`.
- `DELETE /api/v1/costbook/cost-items/:id` requires `costbook.manage` and soft-deactivates the row so historical Estimate references are preserved.

Create requests accept strict `subcategoryId`, `code`, `name`, and `unitOfMeasure` fields plus optional `productionRate`, `laborRateId`, `materialId`, `equipmentId`, `subcontractorId`, and `notes`. The organization is always derived from the authenticated session. Service-level validation rejects a subcategory or linked pricing record that is outside the authenticated organization before the write reaches Prisma/RLS. Update does not re-parent a CostItem; nullable pricing inputs can be explicitly cleared so an edit does not silently retain stale labor/material/equipment/production-rate inputs.

Cost remains derived rather than stored as a flat CostItem price. `UnitCostBreakdown` continues to compose labor, material, and equipment costs using the shared Estimate Engine formulas.

### Assemblies, pricing, history, and supplier feeds

The unified Assembly surface reuses `AssembliesDatabaseService` and the existing `Assembly`/`AssemblyItem` models. Reads require `costbook.read`; ordinary Assembly/component edits require `costbook.write`; lifecycle deactivation requires `costbook.manage`. New components must be active and belong to the authenticated organization, cycle prevention remains enforced, and the database independently validates the parent Assembly plus referenced CostItem/child Assembly tenant scope.

The residential starter catalog adds a versioned, read-only TradeOS recipe library organized by NAHB work groups and CSI section codes. It stores no tenant prices. Each component publishes compatible units and Cost Item kinds. Installation requires `costbook.write`, a complete one-to-one mapping from every recipe slot to a distinct active same-organization compatible Cost Item, and an unused organization assembly code. A successful install atomically writes the recipe into the existing tenant-scoped `Assembly`/`AssemblyItem` tables as a reusable template; the existing unit-cost resolver and Estimate snapshot behavior remain authoritative. The catalog endpoint also returns a derived NAHB/CSI coverage matrix, and the web mapper searches the full organization Costbook instead of relying on a preloaded dropdown. See `docs/architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md`.

Each recipe starts at version 1. The installed assembly detail shows the
installed and current versions and exposes an explicit review before an update.
Review shows structural changes, preserved mappings, and slots requiring a new
Cost Item. Confirmation updates only that tenant's selected template and
records the actor, time, and version transition. Cost Item prices and saved
estimate prices remain as recorded. Future unit-cost resolution uses the
reviewed composition through the existing resolver.


Install-time waste/production overrides (DEV-17 S10, issue #518): the install body accepts two optional fields — `wasteOverridePct` (absolute percentage, 0–100) and `productionRateFactor` (dimensionless multiplier, greater than 0 and at most 10). They are stored on the installed `Assembly` (migration `20261123050000_add_assembly_install_overrides`, nullable columns, no backfill) and applied at pricing time through the existing `CostDatabaseService.getUnitCost` path: the waste override replaces each mapped Material's own `wasteFactorPct` on material legs, and the production factor multiplies each mapped CostItem's `productionRate` on labor/equipment legs. An absolute production rate is not expressible across mixed component units (SF vs CY vs EA), so the override is a factor, not a rate. The stored `AssemblyItem` quantities stay the recipe quantities — the overrides never rewrite them — and a child assembly always resolves with its own stored overrides, never its parent's. The same two fields are editable after install through the existing Assembly PATCH endpoint (number sets, `null` clears). No price is embedded: the overrides are assumptions, and the estimator's judgment — informed by the recorded assumption — remains the control.

`POST /api/v1/costbook/pricing/preview` requires `costbook.read` and is calculation-only. It reuses shared Estimate overhead/markup/target-margin formulas and persists no pricing policy. `GET /api/v1/costbook/pricing/resolve` also requires `costbook.read`; it resolves tenant-scoped `SupplierPriceObservation` evidence for a requested `canonicalMaterialKey` and returns price, unit, supplier/location, recorded market code/city/state/postal code, observed time, confidence, freshness, observed-vs-inferred state, alternatives, one-line provenance, and `reasonSelected`. Missing location values remain null; no region is inferred from another field. The current regional-supplier adapter is deliberately mapped to the conservative `RECENT_RETAIL_VALIDATION` evidence tier; the presence of a supplier row does not upgrade it to negotiated/account/authorized pricing. `GET /api/v1/costbook/price-history` requires `costbook.manage` and returns independent paginated `materialChanges` and `estimateSnapshots` streams, each with its own total and cursor. Supplier feed transport accepts only trusted server-side HTTPS endpoint configuration, validates feed payloads, and enqueues pending proposals into the existing review flow; Material prices are changed only through approval, which remains transactional with `MaterialPriceAudit`. The supplier review queue uses the same page contract with status/supplier/material filters.


### Costbook Data Foundation — 2026-10-02

The October 2 data-foundation slice extends the existing Costbook rather than adding a second catalog or pricing engine:

- `SupplierProduct.canonicalMaterialKey` remains the supplier-to-canonical identity bridge. A pure deterministic matcher now carries the 12-item Terre Haute pilot registry and favors precision over recall: exact governed identity or complete required-attribute matches auto-link, ambiguous listings stay unlinked for review/new-candidate handling, and hard dimension conflicts fail closed. Supplier evidence import auto-links only the unambiguous `AUTO_LINK` case. `GET /supplier-evidence/products/:id/canonical-match` previews the pure result; `POST` on the same route requires `costbook.manage` and explicitly records a reviewer-selected key from the governed pilot registry.
- `SupplierPriceObservation` remains the dated supplier/store evidence table under the existing forced RLS policies. Imports are now append-oriented at the service boundary: an exact observation-key replay is idempotent, but changed evidence under the same key returns 409 instead of rewriting history.
- `PriceResolver` is a pure selection layer. It evaluates evidence tier, recency, confidence, location and contractor preference; it never chooses a price merely because it is cheapest. Stale/rejected evidence, wrong units and cross-tenant candidates are excluded before scoring.
- The initial endpoint reads only existing tenant-scoped regional supplier observations. Future QBO/ABC/other connectors can feed higher-trust tiers through the same resolver contract without creating parallel pricing stores.
- BLS OEWS remains research/benchmark evidence and never writes a customer bill rate. The governed ingestion command is `npm run costbook:ingest-bls-oews -- --org-id <uuid> --user-id <uuid>`; it submits source-backed rows to the existing research-review queue only. Benchmark resolution prefers Terre Haute MSA `0045460`, then Indiana `18`, then national `US`, retaining the true source geography on fallback.
- The June 2026 ECEC construction benefit value ($15.84/hour on $36.13/hour wages) may be added to an OEWS wage only as an explicitly `inferred`, MEDIUM-confidence national-benefit estimate. Legally required benefits are already included in that ECEC benefit total; payroll taxes are not added again.
- Existing Assembly/AssemblyItem and EstimateLineItem snapshot behavior remains authoritative. This slice does not live-reprice sent estimates or introduce an Assembly version table.

See `docs/architecture/COSTBOOK_IMPLEMENTATION_RECONCILIATION.md` for the requirement-to-existing-system reconciliation that justified each reuse/modify decision.

### Cross-supplier canonical identity — 2026-10-06

Cross-supplier price comparison must use a TradeOS-owned identity, never equality of supplier workbook keys. Static Terre Haute supplier rows therefore keep their original `canonicalKey` for provenance, while `tradeOsCanonicalKeyForSupplierPrice()` resolves only governed aliases and rejects rows whose product text conflicts with the governed identity. `supplierPricesForCanonicalIdentity()` groups only those compatible rows; `cheapestSupplierPrice()` may compare across suppliers only after that mapping succeeds. An unmapped raw key that appears under multiple suppliers returns no comparison instead of silently joining unrelated vocabulary.

The database-backed `CostbookPricingService.resolveCanonicalPrice()` applies the same boundary: governed supplier aliases resolve to a TradeOS identity and query only that identity plus its reviewed legacy aliases inside the authenticated organization. Legacy exact-key lookup remains compatible for a single supplier, but the same ungoverned key spanning multiple suppliers returns no comparison; SPF-stud-shaped keys outside the governed registry are rejected. Governed groups also fail closed on incompatible comparison units when no explicit unit was requested. Supplier-evidence import may establish a governed canonical link on initial creation but never rewrites `SupplierProduct.canonicalMaterialKey` on re-import; the manager review route remains the mutation path for existing mappings. No schema, migration, RLS, permission, Material price, or Estimate snapshot behavior changes in this slice.

The generated assembly-price evidence also fails closed on the known 2x4 precut-stud mismatch: a 104-5/8 in. Niehaus stud is no longer used to price the 92-5/8 in. interior-wall stud component. Until compatible evidence and unit conversion are both governed, that component remains unpriced rather than substituting a dimensionally different product. Other generated assembly matches remain legacy name/unit evidence and still require their own canonical-quality audit.

### Legacy generated assembly-price audit — 2026-10-08

`pricedAssemblies.ts` is a historical generated snapshot, not an authoritative cross-supplier pricing surface. `legacyAssemblyMatchAudit.ts` carries a conservative rejection registry for rows whose checked-in assembly requirement and supplier product conflict on an identity-defining dimension, product type, or material/use specification. `auditLegacyAssemblyPriceMatches()` reports those findings and `AUDIT_FILTERED_LEGACY_PRICED_ASSEMBLY_COMPONENTS` filters them without selecting replacements. The raw rows remain unchanged for provenance.

This audit does not certify every remaining generated match, regenerate the historical `ASSEMBLY_MATERIAL_COSTS` rollups, write SupplierProduct mappings, change Material prices, or reprice Estimates. Current supplier comparison must continue through the governed canonical-identity and tenant-scoped price-resolution paths.

### Research candidate review queue (Stage 6)

`docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md` Stage 6: a persisted, org-scoped queue for researched candidates awaiting human review before any of their fields may become a real `CostItem`/`Material`/`LaborRate`/`Equipment` row.

- `GET /api/v1/costbook/candidates` and `GET /api/v1/costbook/candidates/:id` require `costbook.read`.
- `POST /api/v1/costbook/candidates` requires `costbook.write`; every candidate starts in the `candidate` review state — the request body cannot set `reviewStatus`, `reviewedBy`, `reviewedAt`, or promotion fields.
- `POST /api/v1/costbook/candidates/:id/review` requires `costbook.manage` (mirrors supplier-integration's approve/reject boundary); `reviewedByUserId` is always the authenticated caller's own user id, never a caller-supplied string.
- `POST /api/v1/costbook/candidates/:id/promote` requires `costbook.manage`; the only path that copies a candidate into a real `CostItem`. It re-checks `isEligibleForCostbookPromotion()` against the persisted row, requires an existing Subcategory matching the candidate's `category` (422 otherwise — it does not create hierarchy), and writes through the existing `CostbookService`/`CostDatabaseService` methods, serialized per-candidate by a Postgres advisory lock so repeated calls cannot duplicate the production record.

Normalization, matching, and audit (added 2026-09-12):

- `GET /api/v1/costbook/candidates/summary` (`costbook.read`) returns real per-organization queue counts; an empty queue reports zeroes.
- `GET /api/v1/costbook/candidates/corpus-report` (`costbook.read`) returns a deterministic classification of the shared read-only Knowledge Engine corpus, produced by the same normalizer the ingestion route uses.
- `GET /api/v1/costbook/candidates/:id/match` (`costbook.read`) returns read-only duplicate analysis against this organization's own catalog through `CostDatabaseService.search`/`getUnitCost` — `new-candidate` / `probable-match` / `ambiguous-match` / `conflict` with signed price deltas. An ambiguous or conflicting match names no target, so name similarity alone can never steer an overwrite.
- `POST /api/v1/costbook/candidates/from-knowledge` (`costbook.write`) normalizes one Knowledge Engine corpus item into an unreviewed candidate, or fails with 422 naming the missing evidence. It can never approve or promote.
- Review and promotion append an immutable `ActivityEvent` (`entityType: "costbook_research_candidate"`) inside the deciding transaction, recording the reviewer, outcome, provenance, and the Cost Item a candidate became. This reuses the existing org-scoped, RLS-protected activity feed rather than adding a second audit store.

`app/modules/costbook/knowledgeCandidateNormalizer.ts` and `app/modules/costbook/candidateMatch.ts` are pure modules — no Prisma, no organization, no I/O — so normalization and matching cannot mutate Costbook state. Normalization fails closed and never fabricates provenance: a record asserting no source stays `unverified-legacy` and cannot become a candidate.

See `docs/API_REFERENCE.md` for the full route/DTO contract.

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

Costbook-specific permission keys:

- `costbook.read`
- `costbook.write`
- `costbook.manage`

Current behavior:

- owner/admin: full Costbook permissions
- dispatcher, technician, and legacy estimator: read-only Costbook access
- legacy viewer: no Costbook access
- lifecycle activation/deactivation requires `costbook.manage`; ordinary editable fields remain under `costbook.write`

## Lifecycle and statuses

- assemblies may be marked `isTemplate` for reusable quick-add behavior
- materials participate in supplier review queue history through related audit records
- labor rates use `active`; delete is soft deactivate
- materials use `isActive` (migration `20260912120000_add_material_active_state`); API delete is soft deactivate and `materials_write_policy` (already `costbook.manage`-gated) covers the new column without any RLS change
- Costbook workspace foundation state uses `foundation`, `active`, and `archived`
- Division/Category/Subcategory use `isActive`; API delete is soft deactivate and active descendants cannot be stranded beneath inactive parents
- CostItem uses `isActive`; API delete is soft deactivate so historical Estimate/Change Order references remain valid

## Frontend surfaces

- Estimate Builder and AI Estimate Assist consume existing organization-scoped CostItems/Assemblies through estimating services; Estimate lines preserve the source IDs and pricing values captured at line creation
- `/costbook` is the search-first pricing workspace. Materials, Labor, Equipment, and Assemblies remain separate real server-paginated catalogs, but the landing surface makes those four catalogs the primary navigation/search decision instead of leading with foundation/admin counts. Recent Material pricing is shown with the stored unit cost plus only the supplier and `lastPriceUpdate` facts actually present on the Material DTO.
- `PricingProvenance` is the shared frontend evidence primitive. Its ordinary Material mode intentionally has no confidence/freshness verdict: supplier name and last-price-update date do not become “verified”, “high confidence”, “current local”, or a stale/not-stale classification. Its Research mode may show the richer stored provenance status, source/date, retrieval date, regional basis, and confidence because those fields actually exist on `CostbookResearchCandidate`.
- `/costbook/materials` leads with the existing server-side search/filter/pagination controls and renders Material rows around current stored price, supplier/date evidence, active state, and permission-aware edit/deactivate actions. Create/edit remains the existing Costbook write path; manager-only deactivation remains unchanged.
- `/costbook/labor-rates` provides real-data labor-rate management
- `/costbook/equipment` provides real-data equipment management
- `/costbook/divisions` renders Division → Category → Subcategory management
- `/costbook/cost-items` provides real-data CostItem create/edit/deactivate management, read-only behavior for actors without writes, responsive desktop/mobile presentation, and honest empty/load/error/mutation states
- `/costbook/assemblies` provides NAHB-group/CSI-code starter browsing and safe Cost Item mapping/installation alongside Assembly create/edit/deactivate, component composition, template state, current unit-cost display, and permission-aware states. Selected Assemblies now link to the read-first detail route.
- `/costbook/assemblies/[id]` is the canonical estimator-first Assembly detail. It reads the existing organization-scoped Assembly, bounded component page, and recursively resolved current unit cost. The page shows stored scope/description and quantity-per-output-unit recipe rows, but does not infer sell price, gross margin, confidence, job inputs, or component-level provenance that the API does not expose. Unit-cost failure degrades locally so the recipe remains inspectable. Estimate application remains in the Estimate Items workflow rather than becoming a direct mutation from Costbook detail.
- `/costbook/pricing` provides a calculation-only pricing preview
- `/costbook/price-history` separates audited Material price changes from Estimate pricing snapshots
- `/costbook/research-review` remains the human review surface for researched pricing candidates and now renders its stronger source evidence through the shared `PricingProvenance` primitive. Real queue/corpus counts, match analysis, approve/reject, and explicit promotion behavior are unchanged; approval/promotion remain `costbook.manage` actions and research never becomes production pricing merely by appearing in the queue.
- `/costbook/supplier-evidence` is the review surface for persisted regional supplier observations. It supports product/observation/canonical-key search plus price-status filtering, preserves stored observation currency, and uses server-backed cursor pagination so older evidence remains reachable. It shows truthful priced/unavailable/not-listed/needs-review evidence and previews the existing deterministic pilot canonical matcher. Managers may confirm only the matcher’s current governed suggested canonical key through the reviewed-match route; the backend re-runs the matcher and refuses a different key or a relink of an already-linked product. The UI and mutation never write `Material.unitCost`, `SupplierPriceUpdate`, Estimate pricing, or a customer sell price.

No organization-wide “price health” score or stale-age threshold is derived by this frontend. Supplier proposals, research candidates, and Athena recommendations remain review/recommendation inputs and do not auto-write production Costbook pricing.

## Tests

- `app/tests/cost-database.service.test.ts`
- `app/tests/costbook-knowledge-candidate-normalizer.test.ts`
- `app/tests/costbook-candidate-match.test.ts`
- `app/tests/costbook-candidate-pipeline.service.test.ts`
- `app/tests/costbook-candidates.controller.test.ts`
- `web/src/components/costbook/research-review-model.test.ts`
- `web/src/app/(app)/costbook/research-review/research-review-route.test.ts`
- `web/src/app/(app)/costbook/costbook-pricing-intelligence-contract.test.ts`
- `web/src/app/(app)/costbook/assemblies/[id]/assembly-detail-contract.test.ts`
- `app/tests/cost-database.tenant-references.test.ts`
- `app/tests/costbook-cost-items.rls.integration.ts`
- `app/tests/costbook.service.test.ts`
- `app/tests/costbook.controller.test.ts`
- `app/tests/costbook.migration.test.ts`
- `app/tests/costbook-materials.migration.test.ts`
- `app/tests/costbook-labor-rates.migration.test.ts`
- `app/tests/costbook-hierarchy.migration.test.ts`
- `app/tests/costbook.rls.integration.ts`
- `app/tests/material-price-audit.test.ts`
- `app/tests/assemblies-database.service.test.ts`
- `app/tests/assembly-starter-catalog.test.ts`
- `app/tests/estimate-engine.formulas.test.ts`
- `app/tests/costbook-assemblies.rls.integration.ts`
- `app/tests/costbook-pricing.test.ts`
- `app/tests/estimate-costbook-snapshot.test.ts`
- `app/tests/supplier-integration.feed.test.ts`
- `app/tests/costbook-candidate-cost-item.schema.test.ts`
- `app/tests/costbook-candidate.service.test.ts`
- `app/tests/costbook-research-candidates.migration.test.ts`
- `app/tests/costbook-candidates.rls.integration.ts`

## Implementation notes

- The authenticated Costbook workspace is a compatibility-preserving boundary around existing catalog tables/services, not a parallel pricing domain.
- `cost-database` and `assemblies-database` services import the shared `round2()` helper from `estimate-engine/formulas.ts` rather than defining private rounding behavior.
- CostItem and Assembly write validation are defense in depth over RLS: application checks give deterministic client errors while RLS remains the database-level tenant boundary.
- Existing Estimate line records are historical pricing snapshots; recalculation does not re-fetch current Costbook unit cost for existing lines, while newly added lines capture current Costbook/Assembly pricing.
- Athena Costbook Intelligence is currently read-only/recommendation-only: `lookup` uses CostItem/Assembly search services, while `analyzeMargin` and `recommendPrice` use `CostDatabaseService.getUnitCost()` plus the shared Estimate formula helpers. These tools do not define new pricing math or write through Costbook services.
- The Stage 6 candidate-promotion path (`CostbookCandidateService.promote()`) reuses `CostbookService.createMaterial`/`createLaborRate`/`createEquipment` and `CostDatabaseService.create()` rather than writing Prisma directly, so candidate promotion is subject to the same tenant/reference validation as any other Costbook write.

## Known limitations

- the starter recipe definitions are shared read-only application data, but every installed Assembly remains tenant-scoped and must map to that tenant's active Cost Items
- only `name` columns are trigram-indexed today, so combined name-or-code substring search may still scan when the planner has to satisfy the `code` branch
- supplier feed transport requires explicit operator configuration per Supplier; no supplier-SKU matching layer is implemented
- pricing preview is not a persisted organization-wide pricing-policy/rules system
- Material price-audit events and Estimate snapshots remain intentionally distinct history concepts
- candidate promotion requires an existing Subcategory whose name matches the candidate's `category`; it does not create Division/Category/Subcategory hierarchy, so a candidate for a category with no matching Subcategory cannot promote until one is created
- promoted labor rates set `billRate` equal to the researched `hourlyCost` (no markup assumed) and promoted equipment records the candidate's single flat `equipmentCost` entirely as `operatingCostPerHour` (no ownership/operating split); an org can adjust either after promotion via the existing endpoints

## Deferred work

- persisted organization pricing-policy/rule governance if repository evidence justifies it
- richer supplier-specific connectors and matching beyond the generic trusted-feed transport
- expanded historical pricing analytics/filters beyond the current read model
- Athena Costbook writes or autonomous Costbook mutation only after the existing approval/risk/governance boundaries explicitly authorize such behavior; the current Athena Costbook tools are read-only/recommendation-only
- evaluate trigram indexing for `code` search paths if substring code lookup becomes a measurable bottleneck
- Stage 7 of `docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md`: regenerating the Knowledge Engine export from governed Costbook/candidate records instead of hand-authored seed files. Stages 1-6 have landed — `app/modules/costbook/candidateCostItem.ts` (the contract), `provenance.ts` (the shared `documented | unverified-legacy | placeholder` vocabulary), `knowledgeCandidateNormalizer.ts` and `candidateMatch.ts` (normalization and matching), `candidateCostItemService.ts` plus the `CostbookResearchCandidate` model and routes (persistence, review, promotion, audit), and `/costbook/research-review` (the review UI). No existing Costbook record or pricing value changed in any of that work. See `docs/reports/COSTBOOK_KNOWLEDGE_ENGINE_AUDIT_2026-09-08.md` for why the pipeline exists.
- populating real, cited provenance for Knowledge Engine corpus items: no item carries one today, so the corpus report returns 0 candidate-ready and ingestion correctly rejects every canonical item.

## Last verified date

2026-09-28

## Terre Haute 47802 supplier evidence seed

`app/scripts/seed-supplier-prices-47802.ts` imports the fixed 3,188-row `app/modules/costbook/supplierPrices47802.ts` corpus through `RegionalSupplierEvidenceService` rather than writing a parallel Costbook store. The transform creates deterministic supplier-product and observation keys, preserves dated source URL/file/row evidence, and imports in bounded batches under a tenant-scoped background database session. Missing supplier records are created only for the six suppliers actually represented by the corpus; existing same-tenant supplier records are reused.

Observation dates are mixed after the 2026-12-11 F3 refresh pass: 222 Jones & Sons rows were re-verified against current Jones & Sons collection/product pages (Terre Haute variant where locations are separated, otherwise the uniform collection price) and carry `observedAt: 2026-12-11` with normalized prices recomputed through the workbook package conversion. The remaining 2,966 rows keep their 2026-09-13/14 observation dates: Lowe's/Home Depot workbook product URLs largely 404 or resolve to the wrong product with no price in fetched page text, Menards exact product pages state no store (so Terre Haute provenance cannot be established from the page), Niehaus pages return 403 to text fetch, and ABC Supply production pricing is account/branch restricted (sandbox pricing is not a substitute). Those rows age out under the 90-day freshness window on 2026-12-12 (2,257 rows observed 2026-09-13) and 2026-12-13 (709 rows observed 2026-09-14) until re-verified from a store-scoped source or supplier quote. No fresh date is stamped on a price that was not re-verified.

The seed intentionally omits the corpus's `canonicalKey` from import input. Only the existing governed matcher may auto-link a newly seen product when current product evidence is unambiguous; otherwise canonical identity remains null/reviewable. Imported observations remain evidence only: they do not change `Material.unitCost`, approve queued supplier price changes, or alter historical Estimate snapshots. Exact replay is idempotent, while changed evidence under an existing observation key fails closed.

### F3 refresh path and stale-labelled lapse (2026-12-11)

The baseline refresh procedure is the [F3 supplier price refresh runbook](../operations/f3-supplier-price-refresh-runbook.md): 90-day freshness window (AIE-003 D1), 60-day refresh cadence starting at least 14 days before a batch lapses, exact product/variant/package match with Terre Haute provenance, and never a fresh `observedAt` on an unverified price. `app/modules/costbook/supplierPriceRefresh.ts` is the wired fetcher (Jones & Sons product JSON; structured `blocked` errors for store-scoped Lowe's/Home Depot/Menards, 403-blocked Niehaus, and account-priced ABC Supply), driven review-first by `npm run costbook:refresh-47802`, which never writes the corpus. Aged-out retail evidence resolves stale-labelled per AIE-003 D2 / §12 Q2: `resolvePrice` returns it only as a labelled fallback when no fresher evidence exists (`confidence: "STALE"`, D2 confirm-before-quoting warning), and `CostbookPricingService.resolveCanonicalPrice` queries it only on the gap path. Expired negotiated quotes still leave a price gap.

## Codes & Permits advisory pilot (proposed, 2026-11-08)

A read-only, curated index of **official code/permit source references** is proposed under `/api/v1/costbook/codes` with a contractor-facing `/costbook/codes` page. It requires `costbook.read` and validates explicit state/county/topic/search inputs. The initial index covers Vigo County zoning §§5/16 and statewide Indiana building/electrical and INDOT permits. Every item includes issuer, citation, URL, source and review dates, a verification action, and `applicability: unverified`. Local zoning is never returned for another county.

This index does **not** mirror copyrighted building codes, assert compliance, choose footing/wiring, determine parcel setbacks, authorize signage, invent permit fees, add estimate lines, change Costbook prices, or write tenant data. It is not a source of automatic legal or engineering approval. See [Codes & Permits pilot](../architecture/COSTBOOK_CODES_PERMITS_PILOT.md) for ownership, provenance and release gates. **Status: proposed branch; no deployed acceptance claimed.**

### Read-only Athena official-reference capability (proposed 2026-11-08)

The same proposed pilot registers `tradeos.athena.tools.costbook.code.references` through the canonical Athena tool registry. Athena reads the in-code reference registry, while the authenticated browser/API reads reviewed rows from the database-backed Codes & Permits registry. The initial seeded records match, but these are separate runtime read paths: database review changes do not automatically update Athena. The tool responds only with citations, applicability warnings and authority-verification actions. It uses `costbook.read` and creates no Estimate cost or legal approval. Review and release evidence are pending.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters across cost-database, labor, materials, equipment, assemblies, and costbook routes (including codes permit-task/fee-review/estimate IDs) return `400 Validation failed` when malformed, before the controller. The starter-catalog `:templateId` is a slug (e.g. `site-excavation`) and the ABC `:itemNumber` is an opaque item number; neither is UUID-gated. The permit-task and fee-review list `?projectId=` query parameter is likewise UUID-validated in the controller.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1640 | fix(518): CSI 04 Masonry division + render reviewedOn/regionalBasis provenance |

Note (2026-12-28, Train C-M2 #1638): catalog price-freshness surfacing (D1/D2 labels) and estimate-line recipe snapshots (`recipe_snapshot_json`, additive nullable, no backfill) land via integration batch. Freshness is surfacing only — no invented prices, stale stays labelled; manifest regenerated to 122 with the batch's other additive migrations.

Note (2026-12-28, Athena honesty lane, held draft): Costbook rows carry additive `priceAsOf` (oldest priced-component date for org rows, corpus sourceDate for reference rows) and Athena Costbook tools label D1/D2 freshness (material 90 days, labor 12 months, undated/non-documented reference pricing unverified). Pre-LSA-#26-128 Indiana plumbing passages (675 IAC 16-1.4 effective before 2026-11-27) are stale-labelled "unverified — reference data, confirm before quoting" until recollection. Athena generation ledger gains a `reserved` status for reserve-before-call/settle-after daily spend accounting (cap unchanged). Nothing merged, deployed, or enabled.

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

Quote-input protection (Jan 1, 2027): canonical price lookup refuses mixed comparison units from a single supplier when no unit is named; tile-demolition contractor bags corrected to 0.11 EA/SF (recipe history revision 2, no silent repricing).

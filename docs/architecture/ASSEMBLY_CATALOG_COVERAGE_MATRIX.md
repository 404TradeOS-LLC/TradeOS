---
status: current
owner: costbook
last_verified: 2026-12-24
source_of_truth: true
related_docs:
  - docs/architecture/ASSEMBLY_CATALOG_IMPLEMENTATION.md
  - docs/architecture/ASSEMBLY_CATALOG_COMPLETION_EVIDENCE.md
related_code:
  - app/modules/assemblies-database/catalog.ts
  - app/modules/assemblies-database/tradeosCatalogAdapter.ts
  - app/modules/assemblies-database/kitchenGapCatalog.ts
  - app/modules/assemblies-database/openingsApplianceGapCatalog.ts
  - app/modules/costbook/tradeosAssemblies.ts
  - app/tests/assembly-starter-catalog.test.ts
  - app/tests/costbook-nahb-phases.test.ts
---

# Assembly Catalog — NAHB Phase × CSI Division Coverage Matrix

Verified 2026-12-24 against `origin/main` at `2e0b3f224` (issue #518).
Counts below were derived from the catalog source files, not hand-maintained:
the 88 research recipes in `app/modules/costbook/tradeosAssemblies.ts`
(`TRADEOS_ASSEMBLIES`), the 2 kitchen-gap and 3 openings/appliance recipes in
`app/modules/assemblies-database/kitchenGapCatalog.ts` /
`openingsApplianceGapCatalog.ts`, and the 14 reviewed starters in
`app/modules/assemblies-database/catalog.ts` (`ASSEMBLY_CATALOG`), composed by
`EXPANDED_ASSEMBLY_CATALOG` in `tradeosCatalogAdapter.ts`.

**Headline: 107 templates, 107 installable, 0 install-blocked.** The last two
source-blocked recipes were resolved 2026-12-18 (#1464): SRC-0050 registered
as the NKBA Kitchen Planning Guidelines Billy confirmed, and the SRC-0049
citation dropped at his direction (SRC-0049 remains unregistered and uncited).
`app/tests/assembly-starter-catalog.test.ts` pins the 107 total, unique
ids/codes, and an empty blocked list (`pending` equals `[]`); the install API
still fails closed with 422 on any future `blockingReasons` drift.

## Scope decision: NAHB phase 6000 is out of scope for v1

NAHB phase **6000 (Completion and Inspection) has zero recipes and is out of
scope for v1** — recorded founder decision (Billy, issue #518). This closes
the open question carried since the 2026-11-22 S11 coverage-gap assessment.
Punchlist/completion work is not assembly work in v1; the empty 6000 row is
intentional, not a gap to fill. `app/tests/costbook-nahb-phases.test.ts` pins
the 6000 count at 0 for the research corpus. Note the API coverage payload
(`EXPANDED_ASSEMBLY_CATALOG_COVERAGE`) filters out empty groups, so phase 6000
does not appear as a row in the served coverage — absence there means
"intentionally empty," per this decision. Reopening 6000 requires a new
founder decision, not a catalog edit.

## Two vocabularies — read the matrix correctly

The catalog overlays two NAHB vocabularies, and only one of them is phased:

- **93 phase-tagged recipes** (88 research + 2 kitchen-gap + 3
  openings/appliance) each carry a `nahbPhase` (1000–6000) and a
  `csiDivision`. These are the rows of the phase × CSI matrix below.
- **14 reviewed starters** carry a browse group (`nahbGroup`: Site work,
  Foundation, Framing, …) and a `csiDivision`, but **no `nahbPhase` field**.
  They are not assigned to phases in code, so this document does not invent a
  phase for them; they are tabulated separately below and included in the
  all-107 CSI totals.

## Phase × CSI matrix (93 phase-tagged recipes)

Cell = recipe count. Row totals: 1000: 13, 2000: 11, 3000: 10, 4000: 18,
5000: 41, 6000: 0 (out of scope v1, above). Research-only phase counts
(13/11/10/16/38/0) are pinned by `app/tests/costbook-nahb-phases.test.ts`;
the gap recipes add 2 to phase 4000 (window, garage door) and 3 to phase 5000
(wall cabinet, countertop, dishwasher).

| NAHB phase | 02 | 03 | 04 | 06 | 07 | 08 | 09 | 11 | 12 | 22 | 23 | 26 | 31 | 32 | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 Preparation Preliminaries | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 13 |
| 2000 Excavation and Foundation | 0 | 5 | 1 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 11 |
| 3000 Rough Structure | 0 | 0 | 0 | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 |
| 4000 Full Enclosure (Dry-in) | 0 | 0 | 1 | 0 | 14 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 18 |
| 5000 Finishing Trades | 0 | 0 | 0 | 8 | 3 | 2 | 13 | 1 | 3 | 4 | 3 | 4 | 0 | 0 | 41 |
| 6000 Completion and Inspection (out of scope v1) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| **Phase-tagged total** | **9** | **5** | **2** | **18** | **19** | **5** | **13** | **1** | **3** | **4** | **3** | **4** | **3** | **4** | **93** |

Empty cells outside phase 6000 carry no recorded intent: this matrix states
what exists, not that an empty cell is intentionally empty or genuinely
missing. That distinction remains qualified-estimator work (see the S11
assessment referenced in `ASSEMBLY_CATALOG_IMPLEMENTATION.md`); only the 6000
row is decided.

## Reviewed starters by browse group (14, no phase field)

| Starter browse group | Recipes | CSI divisions |
|---|---:|---|
| Site work | 1 | 31 |
| Foundation | 1 | 03 |
| Framing | 1 | 06 |
| Exterior shell | 2 | 07 |
| Interior finishes | 4 | 08, 09 |
| Cabinets and trim | 1 | 06 |
| Electrical | 1 | 26 |
| Plumbing | 1 | 22 |
| Mechanical | 1 | 23 |
| Outdoor living | 1 | 06 |

## CSI division totals (all 107)

Fourteen CSI divisions are represented. Totals are the phase-tagged column
totals plus the starters (03: +1, 06: +3, 07: +2, 08: +1, 09: +3, 22: +1,
23: +1, 26: +1, 31: +1):

| CSI | Division | Recipes |
|---|---|---:|
| 02 | Existing Conditions | 9 |
| 03 | Concrete | 6 |
| 04 | Masonry | 2 |
| 06 | Wood, Plastics, and Composites | 21 |
| 07 | Thermal and Moisture Protection | 21 |
| 08 | Openings | 6 |
| 09 | Finishes | 16 |
| 11 | Equipment | 1 |
| 12 | Furnishings | 3 |
| 22 | Plumbing | 5 |
| 23 | HVAC | 4 |
| 26 | Electrical | 5 |
| 31 | Earthwork | 4 |
| 32 | Exterior Improvements | 4 |
| **Total** | | **107** |

Correction to the 2026-11-23 coverage note in
`ASSEMBLY_CATALOG_IMPLEMENTATION.md`: it listed CSI 08 as 5 and its division
totals summed to 106. Recounting from source, CSI 08 is **6** (5 phase-tagged
+ 1 starter interior door) and the totals sum to 107. No recipe changed; the
earlier note undercounted.

## Known classification gaps (still open on main at `2e0b3f224`)

- **CSI 04 missing from `CSI_DIVISIONS`.** Two phase-tagged recipes use
  division 04 (Masonry: one in phase 2000, one in phase 4000), but the
  `CSI_DIVISIONS` constant in `catalog.ts` lists 13 divisions and omits 04, so
  any facet/validation built on that list cannot see them. A fix exists in
  local prep work (issue #518) but is **not on main** as of this verification;
  this matrix counts division 04 from the recipes, not from the constant.
- **Trade-family near-duplicates** remain facet variants: "Finish carpentry"
  (starter baseboard) vs "Finish Carpentry" (research/kitchen), "Sitework"
  (starter excavation) vs "Site Work" (research). Normalization is still open.
- **Reviewed vs research:** only the 14 starters are `review.status =
  "reviewed"` (`reviewedOn: 2026-09-17`); the 93 phase-tagged recipes are
  `research` with `reviewedOn: ""` and require estimator review before
  install. Installable (107/107) does not mean reviewed.

## How to re-verify

Re-derive, don't hand-edit counts: count `csiDivision`/`nahbPhase` pairs in
`tradeosAssemblies.ts` + the two gap catalogs, and `template(...)` starters in
`catalog.ts`; cross-check against `EXPANDED_ASSEMBLY_CATALOG` length and the
pinned counts in `app/tests/assembly-starter-catalog.test.ts` and
`app/tests/costbook-nahb-phases.test.ts`. The API also serves a derived
coverage payload (`coverage` on `GET /api/v1/costbook/assemblies/starter-catalog`,
catalog version `2026.09.1+research88+kitchen2+openings3`), grouped by
`nahbGroup` label rather than phase number and with empty groups filtered out.

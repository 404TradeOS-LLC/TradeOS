---
status: current
owner: costbook
last_verified: 2026-12-24
source_of_truth: true
related_code:
  - app/modules/costbook/sourceUpdateGate.ts
  - app/modules/costbook/provenance.ts
  - app/modules/costbook/priceResolver.ts
  - app/modules/costbook/builderMuseIntake.ts
  - app/modules/costbook/indotUnitPrice2025.ts
  - app/modules/costbook/blsOewsTerreHaute.ts
  - app/modules/costbook/tradeosAssemblySources.ts
  - app/modules/assemblies-database/recipeUpgrade.ts
---

# Assembly Catalog Source and Provenance Policy

Issue #518. This policy governs external source inputs that can influence the
Assembly Catalog, Costbook candidates, installed assembly mappings, or
estimates. It does not create a second pricing engine and it does not embed
national "truth" prices in catalog recipes: recipes stay price-neutral and
every installed assembly resolves cost through tenant-owned Cost Items.

Scope note (founder decision, 2026-12-24): NAHB phase 6000 (Completion and
Inspection) is **out of scope for v1**. Its zero-recipe coverage is an accepted
gap, not a defect to fill under this policy.

## Non-negotiable rules

1. **Provenance before use.** Every source datum carries a recorded source,
   source date or reference period, geography/regional basis, retrieval date,
   and review state before it can influence a candidate, mapping, or estimate.
   Missing provenance resolves to `unverified-legacy`
   (`app/modules/costbook/provenance.ts`), never to "documented".
2. **D2 label.** Unverified, placeholder, or stale reference data is labelled
   exactly `unverified — reference data, confirm before quoting` wherever an
   estimator can see it (AIE-003 D2). Labelled data may inform an internal
   draft only after estimator review; it must never appear in a
   customer-facing estimate draft without that review. The stale-retail
   resolver label in `priceResolver.ts` is the price-specific form of the
   same rule; fresh evidence always wins over a labelled stale fallback, and
   expired negotiated/authorized quotes leave a gap rather than a label.
3. **Approval before effect.** No source update may change installed assembly
   mappings, installed recipe composition, or estimate pricing until a named
   estimator approves that specific update (see "Source-update approval gate"
   below). Ingestion, candidate creation, and benchmark display are not
   approval.
4. **Benchmarks are not prices.** Composite or statistical benchmarks
   (DOT unit prices, OEWS wages, price indices) are reference evidence only.
   They must not be decomposed into, or written directly as, material cost,
   labor rate, equipment cost, loaded cost, or customer bill rate.
5. **No invented fields.** A month-level period is not a date, a statewide
   average is not a local price, and a missing SKU/geography/evidence link is
   a blocker, not a value to synthesize.
6. **Tenant isolation.** Source evidence is shared reference data; installed
   assemblies, mappings, and approvals are tenant-scoped. An approval in one
   organization never authorizes an effect in another.

## Source families

### ODOT (Ohio Department of Transportation unit prices)

- Status on main (2026-12-24): **not ingested and not registered**. No ODOT
  module, dataset, or `SRC-` registration exists in the repository.
- Until a reviewed ingestion registers the source (publisher, dataset title,
  reference period, geography, retrieval date, license/terms) in the assembly
  source registry (`tradeosAssemblySources.ts`) or its successor, ODOT data
  is blocked from candidate creation, mapping suggestions, and estimates.
- If ingested later, ODOT awarded unit prices follow the same rule as INDOT
  CY2025 below: composite installed-price benchmarks for cross-checking only,
  Ohio geography stated explicitly, never decomposed into Costbook cost legs
  and never presented as Indiana/local pricing.

### OES / OEWS (BLS Occupational Employment and Wage Statistics)

- Implemented as BLS OEWS Terre Haute May 2025 wage benchmarks
  (`blsOewsTerreHaute.ts`, `blsOewsIngestion.ts`, `laborBenchmarks.ts`).
  "OES" in issue #518 refers to this program (formerly Occupational
  Employment Statistics).
- OEWS values are employee wage evidence. They enter only as research
  candidates in the tenant review queue; ingestion never writes a
  `LaborRate`. Turning a wage into loaded cost requires the explicit burden
  step (ECEC-derived, labelled `inferred` / MEDIUM confidence), and turning
  loaded cost into a bill rate is always an organization pricing decision.
- Geography fallback is Terre Haute MSA → Indiana → national, and the
  selected row keeps its real geography with the fallback disclosed. A
  fallback value must never be relabelled as local.
- Refresh: a new OEWS release is a source update. It creates new candidates
  under a new source identifier; revised evidence under an existing
  identifier is rejected (409) rather than silently overwritten.

### INDOT CY2025 (Indiana DOT unit-price summary)

- Implemented as a static benchmark table (`indotUnitPrice2025.ts`) parsed
  from the official CY2025 workbook, regional basis "Indiana statewide
  awarded INDOT contracts", and registered in the Athena source registry as
  pending a named reviewer's approval for operational use.
- Values are composite installed construction prices from awarded contracts
  (low/high/weighted average per pay item). They must not map directly to
  `materialCostTypical`, `laborRate`, or `equipmentCost`. Promotion into
  operational pricing requires a later reviewed contract that models
  installed/unit-price benchmark evidence explicitly.
- Freshness: CY2025 is a fixed reference year. It does not become "current"
  with time; any estimator-facing display keeps the CY2025 period and the D2
  label until a named reviewer approves a newer dataset as its replacement.

### BuilderMuse (prepared research workbook)

- Treated as prepared research intake, not trusted production pricing
  (`builderMuseIntake.ts`, `docs/reports/BUILDERMUSE_COSTBOOK_INTAKE.md`).
- Material rows are blocked from candidate creation until separately verified
  provenance supplies exact source date, local geography, supplier SKU, and
  primary evidence (URL or quote). Even then the output is only an
  unapproved research candidate behind the named-human review/promotion
  boundary.
- Price-index rows are escalation reference only (`ESCALATION REFERENCE
  ONLY`); they may inform a freshness/escalation discussion and must never
  become a material price.

## Source-update approval gate

Design (dark implementation: `app/modules/costbook/sourceUpdateGate.ts`,
pure assessment, not wired to any route, service, or UI yet — zero-deploy
prep for #518):

- A **source update** is any change to source evidence that could alter a
  candidate, an installed mapping, an installed recipe, or estimate pricing:
  a new dataset release, a revised value, a re-registered source, or a
  freshness reclassification.
- The gate classifies each proposed update as `allow`, `require-approval`,
  or `block`, with machine-readable reasons:
  - `block` — unregistered source (ODOT today); benchmark data aimed at a
    direct cost leg (OEWS → labor/bill rate, DOT composite → material/labor/
    equipment); BuilderMuse promotion without verified provenance;
    unverified/placeholder/stale data aimed at a customer-facing estimate
    without estimator review.
  - `require-approval` — the update affects installed mappings or estimates
    and no matching approval is present.
  - `allow` — reference-only display/candidate creation, or an affecting
    update carrying a matching approval.
- A matching **approval** names the estimator, the approval timestamp, the
  exact source identifier and version assessed, the scope approved
  (installed mappings and/or estimates), and confirms the diff was reviewed.
  Approvals do not transfer across source versions, scopes, or tenants, and
  an approval recorded after the update is applied does not retroactively
  authorize it.
- Existing partial gates remain in force and are not replaced by this
  module: recipe upgrades already require explicit review before apply
  (`recipeUpgrade.ts` + review token), and Costbook candidates already
  require named-human promotion. Wiring the gate into those paths (and
  persisting approval/audit rows) is a follow-up slice that needs its own
  tenant/RLS coverage before it can leave dark status.

## Freshness and effective dates

- Material prices: current for 90 days, then labelled stale per D2 (AIE-003
  D1). Labor benchmarks: current for 12 months from reference period.
- Every estimator-facing source value shows its source date/reference period
  and regional basis next to the value; a value whose period cannot be shown
  is treated as unverified and carries the D2 label.
- Assembly-catalog-specific freshness surfacing in the catalog UI remains an
  open #518 item; Costbook-wide freshness (`priceResolver.ts`,
  pricing-provenance UI) is the interim surface.

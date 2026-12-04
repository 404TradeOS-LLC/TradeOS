---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Athena takeoff + construction calculator deterministic tools design

## 1. Problem and approved flow

A contractor types a simple scope — "12 by 14 room, 8-foot walls, one door, one
window" — and Athena today can price it only if the quantities already exist
somewhere: a catalog assembly with a quantity, a stated-total line with
contractor-supplied hours, or a hand-entered estimate line. Nothing in Athena
turns dimensions into quantities. The measurement contract
(`app/modules/assemblies-database/measurement.ts`, PR #1035, slice S8) proved
the hard half of that problem for the Costbook domain: it defines which units
measure what, which conversions are exact, and how a verified takeoff quantity
derives an assembly quantity. But it is a pure library with no Athena surface:
there is no tool that takes dimensions, no tool that converts units, and no
tool that computes board feet, concrete volume, drywall sheets, paint coverage,
or roofing squares. The estimator tools (`create-estimate`,
`update-estimate`, `create-stated-total-estimate`) all take quantities as
inputs; none of them can produce one.

**Approved flow** — the contractor supplies dimensions in chat (or confirms
dimensions Athena parsed from scope text) → a calculator tool computes the
quantity deterministically, with the formula, the waste applied, and the
rounding all visible in the output → the kernel feeds that quantity into the
existing estimator tools (`update-estimate` for a catalog line,
`create-stated-total-estimate` for a stated-total line) with a derivation
record that names the formula, the inputs, and their hash → the estimate line
carries a `calculated` quantity claim whose arithmetic is verified and whose
inputs are contractor-supplied. Prices still come only from the catalog or
from the contractor: a calculator never prices anything, and a calculated
quantity never makes a price verified (§7).

This design is the work behind Billy's tap "Design the takeoff and
construction calculators next" (Dec 4): the calculators are the missing step
between "simple scope in" and "finished job out". They are also deliberately
narrower than the quantity-takeoff MVP (S065, still PLANNED, depends on S064):
S065 owns persisted, versioned takeoff records and the plan-to-measure
workflow. These tools own pure arithmetic on supplied dimensions. They give
S065 and its S8b follow-up (wiring `deriveAssemblyQuantity` to persisted
records and estimate-line snapshot fields) the tool surface to call — they do
not replace them (§11).

## 2. Tool surface

**Decision: seven narrow tools in a new `calculator` area under
`app/modules/athena-tools/calculator/`, each one `.tool.ts` file following
the established `defineTool` pattern, sharing one pure math module. Rejected:
one discriminator tool with a `calculation` enum.**

The registry's existing shape is one narrow tool per capability with
independent versioning — `create-estimate` and `create-stated-total-estimate`
were deliberately not merged for exactly this reason (the stated-total tool's
header says so). Seven tools is more registry surface than one, but each tool
is independently testable, independently versioned, and independently
evaluable; a discriminator enum would force every caller and every eval
fixture to branch on one tool's internals. The shared arithmetic lives in one
new dependency-free module, `app/modules/estimate-engine/calculations.ts`
(next to `formulas.ts`, same purity contract: no Prisma, no I/O), so the
formulas stay single-sourced while the tools stay narrow.

| Tool id | Purpose | Writes? |
| --- | --- | --- |
| `tradeos.athena.tools.calculator.takeoff` | Dimensions + deductions + waste → a net and waste-adjusted quantity in a catalog unit, per measurement family | No — pure compute |
| `tradeos.athena.tools.calculator.convert-units` | Exact conversion between units in the §3 table; refuses anything outside it | No — pure compute |
| `tradeos.athena.tools.calculator.board-feet` | Lumber board feet from thickness × width × length × piece count | No — pure compute |
| `tradeos.athena.tools.calculator.concrete-volume` | Cubic yards from length × width × depth, plus a waste-adjusted and an order quantity | No — pure compute |
| `tradeos.athena.tools.calculator.drywall-sheets` | Whole sheets from net area, sheet size, and waste | No — pure compute |
| `tradeos.athena.tools.calculator.paint-coverage` | Gallons from net area, coats, coverage rate, and waste | No — pure compute |
| `tradeos.athena.tools.calculator.roofing-squares` | Roofing squares from plan area, pitch, and waste | No — pure compute |

**Common tool contract (all seven).** `defineTool` with `owner:
"athena-tools-calculator"`, `risk: "low"`, `timeoutMs: 5_000` (the
estimator tools' value), `compensationPolicy: "none"` (nothing persisted, so
nothing to roll back), and no write permission — these tools read nothing
from the database and write nothing anywhere; the exact permission
declaration follows the costbook lookup tool's read-only precedent at
implementation. Confirmation: none is required for a calculation (read-only
compute); the contractor confirms measurements, not arithmetic (§6). Repeated
calls with the same input return identical output by construction
(deterministic pure functions); the implementation maps that to the SDK's
idempotency field. Inputs are Zod schemas in the tool file, in the stated-total
tool's style: every numeric field `finite()` with explicit bounds, every
string trimmed with a max length, every enum closed. Service dependencies:
none — the tools call the pure `calculations.ts` module directly, so there is
no constructor-injected service and no database to mock. Registration:
`app/modules/athena-tools/registry.ts` gains seven imports, one per tool, in
the existing area-grouped order.

**`takeoff` inputs (provisional shape; the implementation PR finalizes field
names).**

```ts
TakeoffInput = {
  projectId?: string;              // optional scope context; the tool does not load the project
  family: "area" | "linear" | "count" | "volume";   // allowance is not measured (§3)
  dimensions: Array<{ value: number; unit: "IN" | "FT" }>;  // dimension units only (§3)
  deductions?: Array<{ label: string; value: number; unit: "SF" }>;  // openings, explicit only
  targetUnit: string;              // catalog unit the quantity is returned in
  wasteFactorPct?: number;         // 0–50; absent = 0 (no waste on a bare measurement, §5)
  target?: { assemblyId?: string; costItemId?: string };  // what the quantity is for; lookup only, never priced here
  sourceRevision?: string;         // plan revision the dimensions came from, when known
}
```

**`convert-units` inputs.** `{ value: number; from: string; to: string }` —
both units resolved through `normalizeAssemblyCatalogUnit` first; dimension
units `IN`/`FT`/`YD`/`MI` and volume units `CI`/`CF`/`CY`/`GAL`/`L`/`M3`
are accepted as inputs and resolved through the §3.1 linear and volume
tables. A conversion outside the §3 tables is a deterministic error,
never a silent 1:1.

**Calculator-tool inputs.** Each calc tool takes its own dimensions (same
`{ value, unit }` dimension shape), its material parameters (sheet size,
coverage rate, pitch — §3), and `wasteFactorPct?` (0–50; absent = the §5
default for that material). Each returns the exact value, the waste-adjusted
value, and the rounded/order value, each labelled, so the contractor sees the
math instead of a single opaque number (§3).

**What the tools do not take.** No prices, no rates, no catalog lookups
beyond unit normalization and (for `takeoff`'s optional target) resolving the
target's output unit and family through the measurement contract. No
`verified` input: a calculator computes from dimensions; it never attests
that the dimensions are correct (§6).

## 3. Formulas, units, and rounding

**Decision: every formula, conversion factor, and rounding rule is pinned in
this section. The implementation transcribes them into
`calculations.ts`; it does not invent or "improve" them. A formula change is
a version bump on the affected tool, recorded in the derivation record (§6).**

### 3.1 Units: what the calculators accept, and the one rule that governs conversion

The catalog alias table (`normalizeAssemblyCatalogUnit`,
`app/modules/assemblies-database/catalog.ts`) is the authority for recognized
units. The measurement contract (`measurement.ts`) is the authority for
conversion: **exactly one conversion family is defined there — area (SF/SQ/SY),
because its factors are exact (1 SQ = 100 SF, 1 SY = 9 SF). Every other
cross-unit conversion is refused** unless the tables below define it. This
design extends the conversion table in two places, and does not touch the
catalog alias table: dimension units (linear inputs) and the linear + volume
conversion families (§3.1a, §3.1b). The measurement contract itself is
read-only (§8): the new families live in the calculator's `calculations.ts`
table, not in the contract — so a `CY`→`GAL` conversion that the contract
refuses is defined here, for the calculator only, and no other caller gains
it.

| Unit kind | Units | Rule |
| --- | --- | --- |
| Dimension inputs | `IN`, `FT`, `YD`, `MI` | Exact imperial: 12 IN = 1 FT, 3 FT = 1 YD, 5,280 FT = 1 MI. Accepted **only as dimension inputs** to the calculators (a wall measured in inches, a run measured in feet or miles). They are not catalog units and never appear as an output unit. The catalog alias table is not extended: `FT` is not `LF` in the catalog, and this design does not make it so. |
| Area (exact) | `SF`, `SQ`, `SY` | From the measurement contract: 1 SQ = 100 SF, 1 SY = 9 SF. `convertArea` already implements this; the convert tool calls it. |
| Linear output | `LF` | A run measured in FT converts to LF 1:1 (a foot of run is a linear foot). IN converts at 12 IN = 1 LF; YD at 1 YD = 3 LF; MI at 1 MI = 5,280 LF. The full linear table is §3.1a. |
| Volume output | `CY`, `GAL`, `BF` | `CY` is the concrete output; `GAL` the paint output; `BF` the board-foot output (all three are catalog units, volume family). `CY`↔`CF`↔`GAL`↔`L`↔`M3`↔`CI` conversions are defined in the §3.1b volume table — `CY`→`GAL` is defined here (201.9740 GAL per CY), for the calculator only (§3.1). `BF` is a nominal lumber unit, not a true volume: `BF`→anything remains a deterministic error. |
| Conversion-only volume units | `CF`, `CI`, `L`, `M3` | Conversion-only: they appear in the §3.1b volume table and as `convert-units` inputs/outputs, but are not catalog output units — a calculator result is never returned in `CF`, `CI`, `L`, or `M3` (concrete returns `CY`, paint returns `GAL`). The catalog alias table is not extended by them. |
| Count output | `EA`, `SHT` | `SHT` is the drywall-sheet output (catalog count unit). `EA` is the generic count output. No conversion between count units is defined. |
| Never a calculator input or output | `HR`, `DAY`, `TON`, `LB`, `LS` | Mass and time are component rates, not measured work (measurement contract); `LS` is a lump-sum allowance, never a measured quantity. A takeoff in these units is refused with the contract's reason. |

### 3.1a Linear conversions (exact, imperial)

All linear factors are exact by definition. The implementation converts
through inches as the canonical linear base (1 FT = 12 IN, 1 YD = 36 IN,
1 MI = 63,360 IN), so any pair in the table agrees to 4 decimals; the
tabled factors below are the pinned values the implementation transcribes.
`LF` is a run length, not a unit change: a conversion whose target is `LF`
expresses the same length as run feet.

| From → To | Factor | Worked value |
| --- | --- | --- |
| IN → FT | ÷ 12 | 36 IN = 3 FT |
| FT → IN | × 12 | 100 FT = 1,200 IN |
| FT → YD | ÷ 3 | 300 FT = 100 YD |
| YD → FT | × 3 | 100 YD = 300 FT |
| FT → MI | ÷ 5,280 | 5,280 FT = 1 MI |
| MI → FT | × 5,280 | 1 MI = 5,280 FT |
| YD → MI | ÷ 1,760 | 1,760 YD = 1 MI |
| MI → YD | × 1,760 | 1 MI = 1,760 YD |
| IN → LF | ÷ 12 | 24 IN = 2 LF |
| FT → LF | 1:1 | 10 FT = 10 LF |
| YD → LF | × 3 | 10 YD = 30 LF |
| MI → LF | × 5,280 | 1 MI = 5,280 LF |

### 3.1b Volume conversions

Volume factors are pinned in the table below. Where the exact factor
terminates in decimal, the implementation stores the exact value
(`GAL`→`L`, `CF`→`M3`, `CY`→`M3`); where it repeats, the implementation
stores the tabled factor to 5 decimals (`CF`→`GAL`, `L`→`GAL`,
`M3`→`CF`) and `CY`→`GAL` is derived from the tabled `CF`→`GAL` factor
(27 × 7.48052 = 201.97404), so the direct and via-`CF` paths agree
exactly. Outputs are rounded per §3.4 (4 decimals); no fixture pins a
value that sits on a rounding boundary.

| From → To | Factor | Basis | Worked value |
| --- | --- | --- | --- |
| CY → CF | × 27 | exact (3³) | 1 CY = 27 CF |
| CF → CY | ÷ 27 | exact | 27 CF = 1 CY |
| CF → CI | × 1,728 | exact (12³) | 1 CF = 1,728 CI |
| CI → CF | ÷ 1,728 | exact | 1,728 CI = 1 CF |
| GAL → CI | × 231 | exact (US liquid gallon) | 1 GAL = 231 CI |
| CI → GAL | ÷ 231 | exact | 231 CI = 1 GAL |
| CF → GAL | × 7.48052 | tabled to 5 decimals (exact 7.48051948…) | 1 CF = 7.4805 GAL |
| GAL → CF | ÷ 7.48052 | tabled | 7.4805 GAL = 1 CF |
| CY → GAL | × 201.97404 | derived: 27 × 7.48052 | 1 CY = 201.9740 GAL |
| GAL → CY | ÷ 201.97404 | derived | 201.9740 GAL = 1 CY |
| GAL → L | × 3.785411784 | exact | 1 GAL = 3.7854 L |
| L → GAL | × 0.26417 | tabled to 5 decimals (exact 0.26417205…) | 1 L = 0.2642 GAL |
| CF → M3 | × 0.028316846592 | exact (0.3048³) | 1 CF = 0.0283 M3 |
| M3 → CF | × 35.31467 | tabled to 5 decimals (exact 35.31466672…) | 1 M3 = 35.3147 CF |
| CY → M3 | × 0.764554857984 | exact (0.9144³) | 1 CY = 0.7646 M3 |
| M3 → CY | ÷ 0.764554857984 | exact | 1 M3 = 1.3080 CY |
| L → M3 | ÷ 1,000 | exact | 1,000 L = 1 M3 |
| M3 → L | × 1,000 | exact | 1 M3 = 1,000 L |

`M3` is the cubic-metre symbol in this design (not `CM`, which reads as
centimetre). `L` is the litre. `BF` does not appear in this table: a board
foot is a nominal lumber unit, not a true volume, and `BF`→anything
remains a deterministic error (§4). A conversion between two volume units
not connected by this table is likewise refused.

**SQ basis rule (from the contract, restated because the roofing tool depends
on it).** Any output in `SQ` must state the 100-SF definition: the roofing
tool's output record carries `basis: "1 SQ = 100 SF"` on every result, and the
implementation asserts it the same way `assessTemplateMeasurement` does (the
standalone number 100 followed by SF / sq ft / square feet — a bare
substring check would accept "1000 SF").

### 3.2 The takeoff computation

`takeoff` computes one net measured quantity per call, in the requested
family:

- **area:** `net = (length × width) − Σ deductions`, all in SF. Deductions
  are explicit only: the contractor lists each opening with its area. The
  tool never invents a deduction and never applies an automatic opening
  threshold (no "deduct openings over 15 SF" rule — that is an estimator
  judgment, and a silent threshold would hide measured work).
- **linear:** `net = Σ runs`, each run converted to LF.
- **volume:** `net = length × width × depth`, in CY (depth in inches
  converted to feet first: `depth_ft = depth_in / 12`).
- **count:** `net = the stated count`. A count is measured directly, never
  derived from dimensions; dimensions supplied with a count family are a
  validation error (§4).

`wasteAdjusted = net × (1 + wasteFactorPct / 100)`; absent waste means 0%
(§5). Both values are returned, labelled, to 4 decimals.

### 3.3 The construction calculators

**Board feet** (`board-feet`, output `BF`).
`BF per piece = (thickness_in × width_in × length_ft) / 12`. Total =
`Σ pieces`. Waste applies to the total (§5). Example pinned as an eval
fixture: 2×6×8 = 8 BF per piece; 10 pieces = 80 BF; +10% = 88 BF.
Thickness and width are in inches, length in feet — the units are part of the
schema, not inferred.

**Concrete volume** (`concrete-volume`, output `CY`).
`V_CY = (L_ft × W_ft × D_in / 12) / 27`. Returns three labelled values:
`exact` (to 4 decimals), `wasteAdjusted` (exact × (1 + waste), 4 decimals),
and `order` (waste-adjusted rounded **up** to the next 0.5 CY — concrete is
ordered in half-yard increments; a 0.5-CY step is the order increment, not a
rounding of the measurement). Worked fixture: 10 × 20 ft, 4 in → exact
2.4691 CY; +10% → 2.7161 CY; order 3.0 CY. Supplier minimum-load and
short-load fees are supplier facts, not arithmetic — out of scope (§9).

**Drywall sheets** (`drywall-sheets`, output `SHT`).
`sheetArea = sheetLength_ft × sheetWidth_ft` (4×8 = 32 SF, 4×12 = 48 SF;
the sheet size is an explicit input, never defaulted from the material).
`sheets = ceil(netArea × (1 + waste) / sheetArea)` — waste applies to the
area **before** the ceiling, so waste can push the count over a whole sheet.
Worked fixture: 12 × 14 room, 8-ft walls → wall area 416 SF; deductions
door 21 SF + window 15 SF → net 380 SF; +10% → 418 SF; / 32 → 13.0625 →
**14 sheets** (4×8). Ceiling 168 SF → 6 sheets. Total 20 sheets. The tool
returns per-surface sheet counts and the total; it does not decide which
surfaces are walls vs ceiling — the caller passes one surface per call, or a
list of labelled surfaces, and the tool returns one count per surface.

**Paint coverage** (`paint-coverage`, output `GAL`).
`gallons_exact = netArea × coats × (1 + waste) / coverageRate`;
`gallons_order = ceil(gallons_exact)`. Coverage rate is an explicit input
with a default of **350 SF/gal per coat** (manufacturer-stated coverage for
standard interior latex; the default is a starting point the contractor can
override — §12). Coats is an explicit integer ≥ 1; primer is a separate coat
counted the same way, never folded into the finish coats. Worked fixture:
380 SF net, 2 coats → 760 SF; / 350 → 2.1714 gal; +10% → 2.3886 gal;
order **3 gal**. Pail optimization (1-gal vs 5-gal pails) is out of scope.

**Roofing squares** (`roofing-squares`, output `SQ`).
`roofArea_SF = planArea_SF × slopeFactor(pitch)`;
`squares = roofArea_SF / 100`; `wasteAdjusted = squares × (1 + waste)`,
reported to 2 decimals. Pitch is an explicit `rise/run` pair (e.g. 6/12),
never a slope percentage and never guessed from the roof type. Slope
factors are `sqrt(1 + (rise/12)²)`, pinned in the table below — the
implementation transcribes the table, it does not recompute it from a
rounded intermediate (the factor is stored to 3 decimals; the area uses the
tabled factor, so two implementations agree to the cent).

| Pitch | Slope factor | Pitch | Slope factor |
| --- | --- | --- | --- |
| 3/12 | 1.031 | 8/12 | 1.202 |
| 4/12 | 1.054 | 9/12 | 1.250 |
| 5/12 | 1.083 | 10/12 | 1.302 |
| 6/12 | 1.118 | 12/12 | 1.414 |
| 7/12 | 1.158 | other | error (§4) |

Worked fixture: 40 × 30 ft footprint = 1,200 SF plan; 6/12 pitch →
1,200 × 1.118 = 1,341.6 SF; 13.42 SQ; +10% → **14.76 SQ**. Ridge-cap
linear feet, bundle counts (3 bundles per square for architectural
shingles), and starter-strip quantities are manufacturer/supplier facts, not
arithmetic — out of scope (§9). The catalog's shingle default (10% waste,
`catalog.ts` roof-asphalt-shingle template) is the §5 default for this tool.

### 3.4 Rounding rules (global, all seven tools)

| Value kind | Rule | Rationale |
| --- | --- | --- |
| Continuous quantities (SF, LF, CY exact, SQ, BF) | Round to **4 decimals** (Decimal(12,4)) | Matches `deriveAssemblyQuantity` and the `EstimateLineItem`/`AssemblyItem` persistence precision; a converted value that rounds to zero, overflows, or exceeds `MAX_DECIMAL_12_4_QUANTITY` (99,999,999.9999) is a deterministic error, not a stored zero. |
| Discrete purchase units (sheets, gallons-order) | **Ceiling** to whole units | You cannot buy 0.06 of a sheet or 0.39 of a gallon; the order quantity is the next whole unit up. |
| Concrete order quantity | **Ceiling** to the next 0.5 CY | The order increment (§3.3). |
| Money | `round2` (`formulas.ts`) | The calculators return no money; this rule binds the estimator when it prices a calculated quantity. |
| Intermediate values | Never rounded | Rounding applies once, at the output, to the exact computed value. A chain that rounds at each step would drift; the derivation record carries the exact value so any re-computation reproduces it. |

Both the exact and the rounded value are returned, labelled, on every
result. A caller that needs the exact value (the estimator, the derivation
record) uses it; a caller that needs the purchasable value (the order
quantity) uses the rounded one. Neither is hidden.

## 4. Input validation and failure modes

**Decision: every failure is a deterministic error naming the missing or
invalid input. The tools never guess, never substitute a default for a
missing dimension, and never silently correct a unit. A failed call returns
reasons, not a partial quantity.**

| Failure | Rule | Error names |
| --- | --- | --- |
| Missing dimension | A dimension the formula needs and was not supplied. No default length, width, depth, or pitch exists. | The missing field (e.g. `depth` for concrete-volume). |
| Zero, negative, or non-finite value | Any dimension, count, rate, or factor ≤ 0 or non-finite (NaN, Infinity), except waste (0 allowed) and deductions (positive only). | The field and the value received. |
| Unit mismatch | Dimensions in a unit the formula cannot use (e.g. an area input to `board-feet`, a `GAL` dimension to `takeoff` area). | The supplied unit and the family it measures vs the family required. |
| Unknown unit | A unit string that normalizes to nothing in the catalog alias table or the §3 dimension table. | The raw unit string. |
| Conversion outside the table | `convert-units` asked for a pair with no defined factor (BF→GAL, CY→BF, EA→BOX, LF→BF, SQ→LF, …). | Both units and the rule ("no conversion is defined between …"). |
| Deductions ≥ gross area | Net area ≤ 0 after deductions. | The gross area and the total deductions. |
| Waste outside 0–50 | `wasteFactorPct` < 0 or > 50. The 50% cap is a guard against a typo'd "500%" or a misplaced decimal; a legitimate waste above 50% is a contractor override entered as an explicit per-line note, not a calculator input. | The value and the 0–50 bound. |
| Pitch outside the table | `roofing-squares` pitch not in the §3.3 table (rise < 0, rise > 12 with run 12, run ≠ 12). Pitches above 12/12 (mansard, gambrel) need a measured slope length, not a pitch factor. | The pitch supplied. |
| Sheet size not 4×8 or 4×12 | `drywall-sheets` sheet size outside the two stocked sizes. Non-standard sheet sizes are a supplier fact, not a formula input. | The size supplied. |
| Count with dimensions | `takeoff` family `count` supplied with dimensions. A count is measured directly. | The family and the unexpected dimensions. |
| Overflow / underflow | The exact or rounded result is non-finite, rounds to zero, or exceeds Decimal(12,4) — checked on the **converted, rounded result**, not just the input, per the measurement contract's rule. | The computed value and the bound. |
| Missing target resolution | `takeoff.target.assemblyId`/`costItemId` names no catalog row, or the row's output family differs from the takeoff family. | The target id and the family mismatch. The tool returns no quantity for an unresolvable target; it never falls back to a different assembly. |

**Validation order (pinned, so two implementations report the same first
error):** schema shape → value bounds (finite, positive) → unit recognition
→ family/unit compatibility → deduction and waste bounds → conversion-table
membership → computation → result-range check on the rounded value. The
error payload carries every failed check in that order, not just the first —
a contractor who typed two wrong dimensions should not need two round
trips to learn both.

**Clarification, not invention.** When dimensions are missing but the scope
text names the room ("12 by 14 room"), the kernel may ask for the missing
dimension; it may not fill it from a different room, a standard size, or a
catalog default. The existing scope-clarification flow
(`app/modules/ai-estimate-assist/scopeClarification.ts`) is the mechanism;
the calculators themselves contain no clarification logic and no defaults
for dimensions.

## 5. Waste factors

**Decision: waste is never invented. It comes from the catalog when the
target is catalog-backed, from the table below when the material is known
but no catalog target is given, and from the contractor's explicit override
when supplied. A bare measurement with no material and no override carries
no waste.**

| Material / calc | Default waste | Source of the default |
| --- | --- | --- |
| Roofing shingles (`roofing-squares`) | 10% | The catalog: `catalog.ts` roof-asphalt-shingle template ("default component factors use 10% shingle waste"). |
| Vinyl siding (via `takeoff`, area) | 8% | The catalog: `catalog.ts` vinyl-siding template ("default siding factor is 8%"). |
| Concrete (`concrete-volume`) | 10% | Industry-standard ordering allowance for a formed slab (spillage, over-excavation, form variation). No catalog default exists for concrete; this is the design's proposed value — §12. |
| Drywall (`drywall-sheets`) | 10% | Cut waste for standard rectangular rooms. No catalog default exists; proposed — §12. |
| Paint (`paint-coverage`) | 10% | Application loss (roller/brush retention, cut-in, touch-up). No catalog default exists; proposed — §12. |
| Lumber / board feet (`board-feet`) | 10% | Cut waste for straight runs. No catalog default exists; proposed — §12. |
| Bare takeoff, no material target | 0% | A measurement is not a material order. Waste is a material decision applied at the material leg (§3.2). |

**Precedence (pinned).** Explicit contractor override > catalog target
default (assembly `wasteOverridePct`, then `Material.wasteFactorPct`, then
the recipe default in the template's `wasteGuidance`) > the table above >
0%. The override is an explicit `wasteFactorPct` input on every tool,
validated 0–50 (§4). Whichever value wins is recorded in the output
(`wasteApplied: { pct, source: "contractor-override" | "catalog" |
"design-default" | "none" }`) so the derivation record shows where the
number came from. A waste value is never silently inherited from a different
material or a different job.

**What waste is not.** Waste does not cover measurement error (a wrong
dimension is a wrong dimension, corrected by re-measuring, not by padding),
and it does not cover supplier minimums or short-load fees (§3.3). The
`adjustedMaterialCost` formula in `formulas.ts` already applies waste to
material cost; the calculators apply waste to quantities, and the estimator
must not apply it twice: when a line's quantity already carries waste, the
line's `wasteFactorPct` is 0 / absent, and the derivation record is the
proof. The implementation PR adds a test that prices a waste-adjusted
quantity through `adjustedMaterialCost` with waste 0 and through the
unadjusted quantity with waste applied, and asserts both totals agree.

## 6. Feeding the estimator

**Decision: calculators compute; they never write. The kernel chains a
calculator result into the existing estimator tools, and the derivation
record travels with the quantity. Quantities are applied to estimates only
through `update-estimate` (catalog line) or `create-stated-total-estimate`
(stated-total line).**

```
contractor dimensions ──► calculator tool ──► quantity + derivation record
                                                      │
                                        ┌─────────────┴──────────────┐
                                        ▼                            ▼
                              update-estimate              create-stated-total
                              (quantity + costItemId/      (quantity + unitCost
                               assemblyId + sourceKey)      + sourceKey)
                                        │                            │
                                        └─────────────┬──────────────┘
                                                      ▼
                                            draft estimate line
                                     (quantity + derivation sourceKey)
```

**The derivation record.** Every calculator result returns a
`derivation` object alongside the quantity:

```ts
CalculationDerivation = {
  toolId: string;            // e.g. "tradeos.athena.tools.calculator.drywall-sheets"
  toolVersion: string;       // pinned formula version; a formula change bumps it (§3)
  formulaId: string;         // e.g. "drywall-sheets/4x8"
  inputs: Record<string, number | string>;  // canonical inputs, as supplied
  inputsHash: string;        // sha256 of the canonical inputs JSON, hex
  wasteApplied: { pct: number; source: "contractor-override" | "catalog" | "design-default" | "none" };
  roundingApplied: string;   // e.g. "ceil to whole SHT", "4 decimals"
  exactValue: number;        // pre-rounding value
  sourceRevision?: string;   // plan revision, when the dimensions came from one
  confirmedBy?: string;      // contractor identity, when §6 verification applies
}
```

**The `sourceKey` encoding.** The estimator line carries the derivation in
its existing `sourceKey` field (the stated-total tool already uses
`sourceKey` to encode line targets). Format:
`calc:<tool-short-id>:<toolVersion>:<inputsHash[0:12]>` — e.g.
`calc:drywall-sheets:1.0.0:a3f9c21e77b1`. The 12-hex prefix disambiguates
derivations inside one estimate; the full hash lives in the derivation
record the kernel holds and the eval fixtures pin. A line whose quantity came
from a calculator carries this `sourceKey`; a line whose quantity the
contractor typed carries none. The estimator never re-derives: the line
quantity must equal the calculator's output, and a mismatch between the
`sourceKey`'s hash and the derivation record is a refusal, not a silent
correction.

**Applying a takeoff to an assembly.** When the target is an assembly, the
chain goes through the existing `deriveAssemblyQuantity`
(`measurement.ts`): the takeoff tool's output (family, value, unit) is the
`TakeoffQuantityInput`, and the derivation is refused unless the family
matches the assembly's output family and the area conversion (if any) is
exact. The calculator does not call `deriveAssemblyQuantity` itself — the
kernel does, after the contractor's confirmation below — so the S8
contract keeps its single enforcement point.

**Verification of measurements ("verified" means the contractor's word,
not the calculator's).** The measurement contract requires a takeoff to be
verified before it is applied to an assembly. This design decides what
counts as verified: **dimensions the contractor supplied in the
conversation, or explicitly confirmed when Athena parsed them from scope
text or a plan, are verified; dimensions from any unconfirmed source are
not.** The contractor is the measurer; there is no other verifier, and
requiring a second confirmation turn for dimensions the contractor just
typed would fight the "simple scope in" goal. The kernel passes
`verified: true` (with `verifiedBy`) to `deriveAssemblyQuantity` only under
that rule; otherwise it passes `verified: false` and the derivation refuses
per the existing contract — the calculator output is still usable as an
unconfirmed quantity in chat, labelled as calculated-not-confirmed (§7).
Rejected: a two-step confirmation for contractor-typed dimensions; and the
opposite error, the calculator setting `verified` itself — a pure function
cannot attest to a measurement it did not take.

**The execution posture the chain inherits (verified Dec 4, not assumed).**
The action engine is **armed in production** (`ATHENA_ACTION_ENGINE_ENABLED=true`
on Production since ~Nov 25, verified Dec 4 via `vercel env ls`; staging got
both flags true Dec 4). All 22 tools are live, 10 of them mutating, and all
are risk `low`, so the approval path never engages — an owner/admin chat
message can execute them with no confirmation step. That means a calculator
result chained into `update-estimate` lands in a draft estimate immediately,
with no confirmation gate. **DECIDED Dec 4 ~06:30 EST (Billy's tap): KEEP
ARMED in production.** The chain's execution posture is therefore settled
by founder decision, not assumed: the calculator tools are read-only and
need no confirmation, and the write step executes immediately by design.
The implementation PR must still re-verify the engine state before it lands
and record it in the PR body.

## 7. Evidence kind and Truth Protocol

**Decision: a new additive evidence kind `calculated` and a new fact kind
`quantity`. A calculated quantity is deterministic — its arithmetic is
verifiable — but it is only as good as its inputs. The claim state follows
the inputs, and a calculated quantity never verifies a price.**

The claim builder (`app/modules/athena-kernel/claims.ts`) gains:

- **Fact kind `quantity`** (alongside the `amount` kind #1276 added):
  subject = the measured scope + formula, value = the quantity with its
  unit. Canonical subject form: `"<material/assembly> — <formula>
  (<inputs>)"`, e.g. `"drywall — 12×14 room, 8 ft walls, door 21 SF +
  window 15 SF deducted, 10% waste, 4×8 sheets"`.
- **Evidence kind `calculated`**: `sourceId` = the derivation `sourceKey`,
  `sourceVersion` = the tool version, `sourceHash` = the inputs hash,
  `orgId: null` (a formula is shared, not tenant data), `asOfDate` = the
  calculation time, `expiresAt` = null (quantities do not expire, below).
  Evidence carries the derivation record (§6) so any reader can reproduce
  the number from the inputs.

| Input provenance | Quantity claim state | Label |
| --- | --- | --- |
| Contractor-supplied or contractor-confirmed dimensions (§6), pinned formula version | `verified` | None — the arithmetic is reproducible and the inputs are the contractor's own measurements. |
| Dimensions from an unconfirmed source (unconfirmed plan, scope text Athena parsed without confirmation) | `unverified` | "calculated — inputs not confirmed" |
| Source plan revision superseded after the calculation | `unknown` | Re-derive from the current revision; the old quantity is not asserted. |
| Two different quantities for the same scope + material from different input sets | `conflicting` | Both derivations shown; neither asserted until the inputs are reconciled. |

**Three rules that bound this kind.**

1. **Quantities never go `stale` on a clock.** D1 (90 days materials, 12
   months labor) is a price rule; a dimension does not expire. The
   staleness analogue for quantities is revision supersession (above), not
   time. A quantity calculated a year ago from confirmed dimensions is
   still the same quantity.
2. **A calculated quantity never verifies a price.** The line amount still
   needs its own price claim — catalog (`org-record` /
   `knowledge-reference`) or contractor-stated (`owner-stated`) — verified
   under the existing rules and the #1278 send gate. A verified quantity
   with an unverified price is an unverified line amount; the send gate
   refuses it pre-review exactly as it refuses any other unverified amount.
   The calculator's presence in the chain changes nothing about amount
   verification.
3. **The send gate does not refuse on quantities in v1.** The #1278 gate
   verifies amounts, and quantities are not amounts. A customer estimate
   renders a verified quantity plain and an unverified quantity with its
   "calculated — inputs not confirmed" label (the label renders where the
   customer looks — the estimate line / PDF — in the implementation PR,
   the same bounded UI work as the #1278 labels). Refusing a whole send
   over a quantity would block sends for a number the customer can see is
   arithmetic; the refusal surface stays the amounts. The stricter
   alternative (refuse on unconfirmed quantities) is recorded in §12.

**What the verifier scans.** The existing verifier scans named-fact phrases
from admitted `fact` claims; a `quantity` claim is admitted the same way,
and a draft that asserts a quantity with no admitted `quantity` claim (for
example the model inventing "14 sheets" without calling the tool) is
recorded as invented and withheld — the same rule as amounts and document
assertions (§5 of the AIE-011 design). The model never states a quantity
the calculator did not return.

## 8. Components and data shape

**Decision: one new pure module, seven new tool files, one registry change,
one claim-builder extension, and eval fixtures. No migration, no schema
change, no new claim state.**

| Component | Role in this path |
| --- | --- |
| `app/modules/estimate-engine/calculations.ts` (new) | The pure arithmetic: the §3 formulas, the §3.1 dimension-unit table and the §3.1a linear / §3.1b volume conversion tables, the §3.4 rounding rules, the §5 waste-default table, and the §4 validation as pure functions returning `{ ok, value } \| { ok: false, reasons }` in the `deriveAssemblyQuantity` shape. Dependency-free like `formulas.ts` (no Prisma, no I/O). Formula versions are constants on this module; a formula change bumps the constant and the affected tool's version together. |
| `app/modules/athena-tools/calculator/*.tool.ts` (seven new files) | One `defineTool` per §2 tool. Each file holds only its Zod input schema, its tool definition, and the call into `calculations.ts` — no arithmetic in the tool files, so the formulas have exactly one home. |
| `app/modules/athena-tools/registry.ts` | Seven imports + registrations, area-grouped after `estimator`, in the existing order. No change to the registry's shape or to any existing tool's registration. |
| `app/modules/athena-kernel/claims.ts` | Additive `quantity` fact kind + `calculated` evidence kind (§7). No change to `buildClaims`, `extractUserSuppliedFacts`, or the chat-time section builders beyond admitting the new kind. |
| `app/modules/athena-kernel/truthprotocol.ts` | The `quantity` kind is admitted to the existing destination rules with the §7 state table. No new `ClaimState`; the verifier gains the quantity-claim scan (a draft quantity with no admitted `quantity` claim is invented) and the superseded-revision → `unknown` derivation. No change to the amount rules or the `reviewedGate`/`ownerStatedGate` exceptions. |
| `app/modules/assemblies-database/measurement.ts`, `formulas.ts` | **Read-only.** The calculators call `convertArea`, `familyForUnit`, `deriveAssemblyQuantity`, `round2`, and `adjustedMaterialCost`; they change none of them. The §3.1 dimension-unit table lives in `calculations.ts`, not in the catalog alias table — the catalog's unit authority is not extended by this design. |
| `app/modules/estimate-engine/service.ts` | **Read-only.** The chain calls the existing `addLineItemAndRecalculate` (via `update-estimate`) and `createStatedTotal` (via `create-stated-total-estimate`); no service change. |
| `app/modules/athena-eval/` | Calculator fixtures (§10) in the existing fixtures file + runner support for exact-match quantity cases. |
| Estimate line rendering (PDF / portal) | Label rendering for unverified quantities (§7): the "calculated — inputs not confirmed" label next to the quantity where the customer looks. Bounded UI work, in scope for the implementation PR. |

**Data shape (calculator result — returned by every tool, §6 derivation
included):**

```ts
CalculationResult = {
  toolId: string;
  toolVersion: string;
  quantity: {
    value: number;          // the value to use (rounded/order value, per §3.4)
    exactValue: number;     // pre-rounding value
    unit: string;           // catalog unit (SF, LF, CY, SQ, BF, GAL, SHT, EA)
  };
  wasteAdjusted?: { value: number; pct: number; source: "contractor-override" | "catalog" | "design-default" | "none" };
  orderQuantity?: { value: number; unit: string; increment: string };  // concrete 0.5 CY, sheets/gal whole units
  breakdown?: Array<{ label: string; value: number; unit: string }>;   // per-surface counts (drywall), per-piece BF (lumber)
  derivation: CalculationDerivation;   // §6 — formula, inputs, hash, rounding
}
```

**Schema change: none.** Calculators persist nothing; the derivation
travels in the estimate line's existing `sourceKey` field and in the
kernel's generation record. Persisted takeoff records and estimate-line
takeoff snapshot fields belong to S065/S8b (§11), not to this design — a
calculator result that needs persisting waits for that slice instead of
inventing a column here.

## 9. Limits: what the tools do NOT do

The calculators compute quantities from supplied dimensions. They explicitly
do NOT:

- Price anything. No `unitCost`, no rate, no catalog price lookup, no
  supplier call. A quantity without a price is a quantity; the estimator
  prices it through the existing paths.
- Persist anything. No takeoff record, no estimate write, no database row.
  The tools are pure functions behind a tool definition; persistence arrives
  with S065.
- Measure anything. No plan-file parsing, no photo measurement, no OCR, no
  extraction of dimensions from an image or a PDF. Dimensions arrive
  supplied or confirmed by the contractor (§6); extraction is a separate
  capability (and a separate evidence problem).
- Invent a dimension, a deduction, a pitch, a sheet size, a coverage rate,
  or a waste factor. Every input is supplied, defaulted only where §5
  names the default, or refused (§4).
- Apply a quantity to an assembly. `deriveAssemblyQuantity` keeps its
  single enforcement point (§6); the calculators hand it a quantity and
  the kernel calls it.
- Verify a measurement. Verification is the contractor's attestation (§6);
  the calculator's output is arithmetic on inputs, and the claim state
  follows the inputs (§7).
- Reprice, overwrite, or consult catalog prices, change an estimate's
  status, send, finalize, invoice, or mark anything paid. The write step
  is the existing estimator tools' job, under the live engine posture (§6).
- Replace the S065 quantity-takeoff MVP. S065 owns the plan → measured
  quantities → assemblies → estimate workflow with versioned records and
  reviewable dimensions. These tools are the arithmetic S065 calls; they
  are not the workflow.
- Order materials, optimize pail/bundle counts, or apply supplier
  minimums, short-load fees, or lead times. Those are supplier facts.
- Change `applyReviewedDraft`, the matcher, `deriveClaimState`, or the
  kernel's contractor-chat verification beyond the additive `quantity`
  kind (§8).

## 10. Verification and acceptance

**Eval (new calculator section in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1 1.0,
estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 /
aggregate 0.9375).** Calculator cases are exact-match, not retrieval: a
case passes only when the returned value equals the expected value exactly
(0 tolerance for integer counts; 1e-4 for decimals). The calculator section
has its own pass/fail gate in the verdict, never in the aggregate — the
#1280 documents-section pattern. A formula change that moves a pinned
expected value fails the gate loudly instead of drifting silently.
Fixture count: 52 — 34 in the original design, plus 18 linear/volume
conversion fixtures added Dec 4 (Billy's word: "Add linear and volume
conversions").

| Fixture | Inputs | Expected |
| --- | --- | --- |
| CALC-TAKEOFF-AREA-001 | 12 × 14 ft, deductions door 21 SF + window 15 SF, no waste | net 132 SF (168 − 36) |
| CALC-TAKEOFF-AREA-002 | 12 × 14 ft, no deductions, waste 10% | net 168 SF; waste-adjusted 184.8 SF |
| CALC-TAKEOFF-LINEAR-001 | Runs 8 + 12 + 6 ft | 26 LF |
| CALC-TAKEOFF-VOLUME-001 | 10 × 20 ft, 4 in depth | 2.4691 CY |
| CALC-TAKEOFF-COUNT-001 | Count 14, no dimensions | 14 EA |
| CALC-CONVERT-001 | 2,500 SF → SQ | 25 SQ |
| CALC-CONVERT-002 | 2,500 SF → SY | 277.7778 SY |
| CALC-CONVERT-003 | 100 SQ → SF | 10,000 SF |
| CALC-CONVERT-004 | 10 CY → BF | Refused: no conversion defined (BF is a nominal lumber unit, not a volume) |
| CALC-CONVERT-LIN-001 | 100 FT → IN | 1,200 IN |
| CALC-CONVERT-LIN-002 | 36 IN → FT | 3 FT |
| CALC-CONVERT-LIN-003 | 100 YD → FT | 300 FT |
| CALC-CONVERT-LIN-004 | 1 MI → FT | 5,280 FT |
| CALC-CONVERT-LIN-005 | 5,280 FT → MI | 1 MI |
| CALC-CONVERT-LIN-006 | 24 IN → LF | 2 LF |
| CALC-CONVERT-VOL-001 | 1 CY → CF | 27 CF |
| CALC-CONVERT-VOL-002 | 1 CF → GAL | 7.4805 GAL |
| CALC-CONVERT-VOL-003 | 1 CY → GAL | 201.9740 GAL |
| CALC-CONVERT-VOL-004 | 1 GAL → L | 3.7854 L |
| CALC-CONVERT-VOL-005 | 10 GAL → L | 37.8541 L |
| CALC-CONVERT-VOL-006 | 1 M3 → CF | 35.3147 CF |
| CALC-CONVERT-VOL-007 | 1 CY → M3 | 0.7646 M3 |
| CALC-CONVERT-VOL-008 | 1,728 CI → CF | 1 CF |
| CALC-CONVERT-VOL-009 | 1 CF → M3 | 0.0283 M3 |
| CALC-CONVERT-VOL-010 | 10 CF → GAL | 74.8052 GAL |
| CALC-EDGE-CONVERT-001 | 10 BF → GAL | Refused: no conversion defined |
| CALC-EDGE-CONVERT-002 | 5 CY → BF | Refused: no conversion defined |
| CALC-BF-001 | 2×6×8, 10 pieces, waste 10% | 80 BF; waste-adjusted 88 BF |
| CALC-BF-002 | 1×4×12, 5 pieces, no waste | 20 BF |
| CALC-CONCRETE-001 | 10 × 20 ft, 4 in, waste 10% | exact 2.4691 CY; waste-adjusted 2.7161 CY; order 3.0 CY |
| CALC-CONCRETE-002 | 24 × 24 ft, 6 in, waste 0% | exact 10.6667 CY; order 11.0 CY |
| CALC-DRYWALL-001 | 12 × 14 room, 8-ft walls, door 21 + window 15, 4×8, waste 10% | walls 14 sheets; ceiling 6 sheets; total 20 SHT |
| CALC-DRYWALL-002 | 100 SF net, 4×12, waste 0% | ceil(100/48) = 3 SHT |
| CALC-PAINT-001 | 380 SF net, 2 coats, 350 SF/gal, waste 10% | exact 2.3886 gal; order 3 GAL |
| CALC-PAINT-002 | 350 SF net, 1 coat, 350 SF/gal, waste 0% | exact 1.0 gal; order 1 GAL |
| CALC-ROOF-001 | 40 × 30 ft plan, 6/12 pitch, waste 10% | 13.42 SQ; waste-adjusted 14.76 SQ |
| CALC-ROOF-002 | 1,200 SF plan, 12/12 pitch, waste 0% | 16.97 SQ (1,200 × 1.414 / 100) |
| CALC-EDGE-ZERO | Any calc, dimension 0 | Refused: value must be positive |
| CALC-EDGE-NEGATIVE | Takeoff area, length −12 ft | Refused: value must be positive |
| CALC-EDGE-DEDUCT | Deductions 200 SF on 168 SF gross | Refused: deductions exceed gross |
| CALC-EDGE-WASTE | Waste 75% | Refused: waste outside 0–50 |
| CALC-EDGE-PITCH | Roofing pitch 14/12 | Refused: pitch outside the table |
| CALC-EDGE-UNIT | Takeoff area, unit GAL | Refused: unit measures volume, family area required |
| CALC-EDGE-FRACTION | Drywall 100 SF net, 4×8, waste 0% | ceil(100/32) = 4 SHT (fractional sheet rounds up) |
| CALC-EDGE-OVERFLOW | Takeoff area 99,999,999 × 99,999,999 ft | Refused: exceeds Decimal(12,4) |
| CALC-CHAIN-001 | Drywall calc → `update-estimate` with the quantity + sourceKey | Line quantity equals the calc output; sourceKey hash matches the derivation record |
| CALC-CHAIN-002 | Takeoff → `deriveAssemblyQuantity` on a matching SF assembly, verified | Derivation ok; assembly quantity equals the takeoff value |
| CALC-CHAIN-003 | Takeoff → `deriveAssemblyQuantity`, unverified | Refused: not verified |
| CALC-CLAIM-001 | Contractor-supplied dimensions → draft asserts the quantity | Quantity claim `verified`, no label |
| CALC-CLAIM-002 | Unconfirmed plan dimensions → draft asserts the quantity | Quantity claim `unverified`, label "calculated — inputs not confirmed" |
| CALC-CLAIM-003 | Draft asserts a quantity no tool returned | Invented; withheld |
| CALC-CLAIM-004 | Verified quantity + unverified price → send gate | Amount refused pre-review (quantity does not verify the price) |

*Fixture note: CALC-TAKEOFF-AREA-001's expected value is 132 SF
(168 − 36), not the 380 SF of the drywall fixture — the drywall fixture's
416 SF gross is wall area (perimeter × height), a different measurement
from a 12 × 14 floor. The fixtures pin both so the two are never confused.*

**Unit / integration tests:**

- Each formula in `calculations.ts` has a unit test per §3 worked example
  plus the §4 edge cases for its inputs; the tests assert the exact and
  rounded values separately.
- The §4 validation order is pinned by a test that supplies two bad inputs
  and asserts both reasons are reported in order.
- Waste precedence (§5) is tested: override beats catalog beats
  design-default beats none; and the double-application test (§5) proves
  a waste-adjusted quantity priced with waste 0 equals the unadjusted
  quantity priced with waste applied.
- The `sourceKey` round-trip test: a derivation record hashes, encodes,
  and re-verifies; a tampered hash refuses.
- The estimator chain tests (CALC-CHAIN-001–003) run against the existing
  estimator tools with no service change.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths, stated in the implementation PR
  body, never presented as passed locally.

**Staging acceptance owed after implementation (before any production use):**

1. A staging scope with dimensions ("12 by 14 room, 8-foot walls, one
   door, one window") yields the §10 drywall fixture's 20 sheets in chat,
   with the derivation visible.
2. A staging estimate line built from a calculator quantity shows the
   quantity and its `calc:` sourceKey; the line amount is priced from the
   catalog, not from the calculator.
3. A staging estimate with a verified quantity and an unverified price
   refuses at the send gate pre-review and passes labelled after the
   DES-10-F2 checklist — proving the quantity does not verify the price.
4. A staging estimate with an unconfirmed-input quantity shows the
   "calculated — inputs not confirmed" label on the quantity in the
   estimate view / PDF.
5. A staging takeoff applied to a mismatched-family assembly refuses with
   the family reason; an unverified takeoff refuses at
   `deriveAssemblyQuantity`.
6. The eval calculator section is green on the staging deployment's
   build (same fixtures, same pinned values).

## 11. Sequencing

- **Depends on:** the S8 measurement contract (merged, PR #1035) for
  families, exact area conversions, and `deriveAssemblyQuantity`; the
  estimator tools (`update-estimate`, `create-stated-total-estimate`) for
  the write step; `formulas.ts` for `round2` and `adjustedMaterialCost`;
  the #1278 send gate (merged) for the amount-verification boundary the
  calculators do not cross. No migration, no schema change.
- **Order:** (1) this design PR (draft, queue owns the merge); (2) after
  design approval, a separate implementation PR behind the repository's
  release controls (seven tools + `calculations.ts` + claim-builder
  extension + eval fixtures + label rendering); (3) staging acceptance
  (§10); (4) then production use. No implementation code belongs in this
  design PR.
- **Parallel-safe:** the web-search deterministic-tools design lane
  (running in parallel, branch `feat/athena-web-search-design`) touches a
  different design doc and a different tool surface (search/fetch vs
  arithmetic) — verify disjointness at implementation time by re-running
  the overlap search; if either lands first, rebase onto main. The AIE-011
  implementation (#1280, draft) touches document ingestion/search and its
  own `document` evidence kind, not the calculators or the `calculated`
  kind — the two kinds are additive and independent; the implementation PR
  must not merge them. The F9 PDF lane (#1281, draft) touches the PDF
  generators the label rendering will also touch — the label work lands
  after F9 merges, rebased onto it. The #1267 (ABC capacity guard) and
  #1148 (Figma drift audit) queue work touches neither the calculators nor
  `docs/athena/roadmap`.
- **S065 / S8b relationship (not a dependency, not a replacement).** S065
  (quantity-takeoff MVP, PLANNED, depends on S064) owns persisted,
  versioned takeoff records and the plan-to-measure workflow; S8b wires
  `deriveAssemblyQuantity` to those records and to estimate-line snapshot
  fields. This design's tools are the arithmetic those slices call. If
  S065 lands first, the implementation PR reuses its record shape for the
  derivation record instead of the §6 interim shape; if the calculators
  land first, S065 adopts the §6 derivation record as its input. Either
  order works — the formula layer does not depend on the persistence
  layer, and neither slice may silently change a pinned formula.
- **This design is not the Idea's work.** It advances the
  simple-scope-to-finished-job flow, but the accepted Idea ("Let Athena
  estimates flow into customer drafts") is satisfied by the send-path
  design + implementation + staging acceptance, not by this design.
- **Roll back:** remove the seven tool registrations from `registry.ts`
  (the tools are unreachable without registration) and the claim-builder
  extension; the pure `calculations.ts` module stays inert without
  callers. Estimates already built keep their quantities and sourceKeys;
  the calculator is a computation path with no persisted state beyond
  estimate lines, so there is nothing else to unwind. A formula correction
  is a tool version bump, not a rollback: the old version stays addressable
  in derivation records so existing lines keep their provenance.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Waste-factor defaults per material (§5) | **DECIDED Dec 4 ~06:42 EST (Billy's word, batch decision: "use your recommendation for most").** Waste defaults are 10% for concrete, drywall, paint, and lumber; roofing 10% from the catalog. The §5 table values stand as decided. |
| Rounding policy for fractional purchase units (§3.4) | **Decided in this design: ceiling** for sheets, gallons-order, and concrete-order quantities — you cannot buy a fraction. The alternative (nearest, with the contractor topping up) would under-order by design. A founder word overturns it. |
| Takeoff outputs in a customer-sendable estimate pre-review (§7) | **Decided in this design: quantities render (labelled when unconfirmed); amounts still gate the send.** The send gate refuses on amounts only. The stricter alternative — refuse the whole send on an unconfirmed quantity — is recorded, not chosen: a quantity is arithmetic the customer can check, and refusing on it would block sends over a number that is not a price. **Founder word overturns it.** |
| Measurement confirmation: one step or two (§6) | **Decided in this design: contractor-supplied dimensions are verified by the act of supplying them.** The stricter two-step rule (supply, then confirm) would add a turn to every takeoff and fight the simple-scope goal. **Founder word overturns it.** |
| Linear/volume conversion extension (§3.1) | **DECIDED Dec 4 ~06:48 EST (Billy's word: "Add linear and volume conversions").** Linear conversions IN/FT/YD/MI and volume conversions CI/CF/CY/GAL/L/M3 are added in v1 (§3.1a/§3.1b, 18 pinned fixtures in §10). `BF` stays non-convertible (nominal lumber unit, not a true volume). The measurement contract itself is untouched — the new families live in the calculator's `calculations.ts` table (§3.1), so no other caller gains them. |
| Paint coverage default rate (§3.3) | **DECIDED Dec 4 ~06:42 EST (Billy's word, batch decision: "use your recommendation for most").** Default is 350 SF/gal per coat. Manufacturer rates vary by product (250–400 SF/gal); a contractor who paints with a specific product should override per call. Whether the default should be product-aware (a small rate table by paint type) remains a follow-up, not a blocker. |
| Roofing slope-factor table (§3.3) | The table is pinned from the exact `sqrt(1 + (rise/12)²)` values. Pitches above 12/12 need a measured slope length. Whether gambrel/mansard roofs get a measured-length input in v1 is a scope call. **Open: v1 refuses above 12/12.** |
| Formula versioning vs catalog recipe versions (§3) | Formula versions are tool versions, independent of catalog recipe versions. A catalog recipe change does not bump a formula version, and a formula correction does not bump a recipe. If a formula correction changes a pinned eval value, the eval gate fails loudly — that is the point. **Risk, stated: the first formula correction will fail eval until the fixtures are re-pinned with the reason recorded.** |
| Double waste application (§5) | The estimator must not apply waste twice (once in the quantity, once in the price). The §10 test proves the totals agree, but the rule lives in the implementation, not in a schema constraint — a future estimator change could reintroduce it. **Risk, mitigated by the pinned test.** |
| Action-engine posture (§6) | The engine is armed in production (verified Dec 4); calculator results chained into `update-estimate` land in draft estimates with no confirmation step while it stays armed. **DECIDED Dec 4 ~06:30 EST (Billy's tap): KEEP ARMED in production.** The implementation PR must still re-verify the state before landing. |
| S065 landing order (§11) | Either order works by design, but if S065 lands first and defines a different derivation-record shape, the implementation PR must adopt it instead of §6's shape. **Sequencing risk, owned by the implementation PR.** |
| F9 PDF merge order (§11) | The quantity-label rendering touches the same PDF generators as F9 (#1281, draft). If F9 has not merged when implementation starts, the label work rebases onto it. **Sequencing risk, owned by the implementation PR.** |

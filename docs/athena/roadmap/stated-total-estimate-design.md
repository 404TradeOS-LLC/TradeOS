---
status: draft
owner: platform
last_verified: 2026-12-03
source_of_truth: false
---

# Stated-total estimate path design (fix-list item 17, part 2)

## 1. Problem and approved flow

Athena's estimate tool (`tradeos.athena.tools.estimator.create-estimate`) creates an
EMPTY draft and then prices lines only from catalog matches. There is no path
that takes a contractor-stated total. On a real job this fails outright.

**Worked case (verified Dec 3, 2026).** Billy gave Athena a 7-item Final Punch
List & Cleanup scope for John Crowell, Condo #3 (7929 S Mulberry St, Terre
Haute, IN 47802), total labor **$700**, owner supplies the wall switch,
matching paint, primer, caulk, and approved cleaners. Athena could not build
the estimate. The estimate was created manually in production as ESTIMATE #5,
Draft, $700.00 (project `ff4980a5-136e-4e59-8b2a-372c72602344`). The scope text
was already stored in the project (`Project.simpleScope`) and Athena still
built nothing. All 7 lines were entered by hand as custom items.

Billy's per-line rates for this job (his word, Dec 3, 2026 — the only numbers
this design treats as given):

| Line | Basis | Amount |
| --- | --- | --- |
| Bathtub deep cleaning (cleaning only) | 3 hrs × $40/hr | $120.00 |
| New flooring cleanup, vacuum + damp-mop, ~600 SF | 2 hrs × $40/hr | $80.00 |
| Cabinet painting, one 4-ft cabinet, prime + paint white | 1.5 hrs × $40/hr | $60.00 |
| Window cleaning, 11 windows inside/out | 11 × $15/window | $165.00 |
| Paint touch-ups and caulking (up to 5 labor hrs) | $155.00 (see §3) | $155.00 |
| Final detail cleaning | 2 hrs × $40/hr | $80.00 |
| Garage door wall switch + remotes, install + sync + test | 1 hr × $40/hr | $40.00 |
| **Total labor** | | **$700.00** |

Materials $0.00 (owner-supplied). The lines as first dictated summed to
$625.00; Billy named touch-ups as the plug (+$75 → $155.00, i.e. 3.875 hrs at
$40/hr) so the lines sum to exactly $700.00. That plug decision is part of
the evidence, not a rule the design invents (see §3).

**Approved flow** — contractor states a total → Athena builds scope lines from
the stored or pasted scope text → the contractor supplies per-line hours or
amounts → Athena sums, verifies against the stated total, and surfaces any
variance → the contractor resolves the variance → a draft estimate is created
with owner-stated lines, labelled as such, under the existing review gate.
No catalog pricing is consulted for these lines, no reference price is
overwritten, and nothing is sent, finalized, invoiced, or paid on this path
(§9).

Part 1 of item 17 (draft PR #1274, not yet merged at the time of writing)
adds the seven punch-list labor lines to the vendored catalog at Billy's
rates. This design does not depend on it (§11).

## 2. Input: receiving a stated total

**Decision: accept the total from both the scope text and an explicit builder
field; the explicit field wins when both are present.**

| Input | Contract |
| --- | --- |
| Scope text | The contractor states the total in the same message or scope as the work ("Total labor: $700"). Athena extracts it as a user-supplied amount fact (§5). Extraction proposes; it never silently becomes the estimate total. The composer shows the extracted total back to the contractor for confirmation before any draft is created. |
| Builder field | An explicit "Contractor total" field on the estimate builder / scope step ("Ask Athena"). When present it is authoritative and overrides any total extracted from scope text. This is the durable, unambiguous input; the scope-text extraction exists because the Crowell total arrived in the scope text. |
| Absent total | If no total is stated anywhere, this path does not run. Athena must not invent a total, must not substitute a catalog sum for a stated total, and must say so (fall back to the existing catalog-priced draft flow, which is a different path). |

**Distinguishing a stated-total estimate.** The estimate carries an explicit
pricing-basis marker, `pricingBasis`, with values `catalog` (default),
`stated-total`, and `mixed` (some lines catalog-priced, some owner-stated).
The marker is set at creation by the new tool (§8) and rendered wherever the
total renders: the builder header, the estimate list, and the Review step show
"Contractor-stated total" for `stated-total` estimates. Deriving the basis
from line sources at read time is fragile (a mixed estimate has no single
basis), so the design specifies a column, not a derivation (see §8).

**Rationale.** The Crowell total arrived inside the scope text, so a path
that only accepts a builder field would have failed this job. But parsed
money is fragile — a "$700" in scope text could be a material budget, a
deposit, or a not-to-exceed figure — so extraction must be confirmed and the
explicit field must win. The marker exists because the builder, the Price
stage, and the customer-facing documents all behave differently for a
contractor-stated total than for a catalog-priced one (§4, §6).

## 3. Allocation: splitting the total across lines

**Decision: primary mode (a) — the contractor supplies per-line hours or
amounts and Athena sums and verifies — with (c), a contractor-named plug
line, as the only sanctioned remainder mechanism. Mode (b) is rejected.**

| Mode | Verdict | Rationale |
| --- | --- | --- |
| (a) Contractor supplies per-line hours/rates (or per-line amounts); Athena sums + verifies | **Primary** | This is what actually happened: Billy dictated hours per line (3 / 2 / 1.5 / 2 / 2 / 1 hrs at $40/hr, windows 11 × $15). The contractor's own numbers are the evidence. Athena's job is arithmetic and verification, not pricing. |
| (b) Athena proposes a split from catalog rates; contractor adjusts | **Rejected** | Catalog rates contradict the contractor's rates ($75/hr touch-up vs $40/hr; $185/window vs $15/window). A catalog-derived split would fight the stated total and reintroduce exactly the failure this path exists to avoid. Catalog rates may be shown as a comparison, never as the proposed split. |
| (c) A plug line absorbs the remainder | **Allowed only when contractor-named** | The Crowell $75 gap was closed this way: Billy named touch-ups as the plug (+$75 → $155.00). The plug must be named by the contractor, recorded as a plug (which line, how much, why), and labelled in the draft. Athena must never invent a plug, never silently pad a line, and never auto-scale lines to fit. |

**Mismatch rule — variance blocks, never silently adjusts.** After the
contractor's per-line numbers are in, Athena computes
`variance = statedTotal − Σ lineAmounts` and:

- `variance = $0` → proceed to draft creation.
- `variance ≠ $0` → the draft is NOT created and the estimate cannot proceed
  to finalize. The composer and the builder show the variance (stated total,
  line sum, difference, per-line amounts) and require the contractor to do
  one of: adjust a line amount, name a plug line (with the plug amount
  recorded), or correct the stated total. The variance check is an additional
  pre-finalize gate for stated-total estimates, on top of the existing
  DES-10-F2 review checklist (exclusions + price sources reviewed), which
  already gates `finalize()`.
- Rounding: all money is `round2` (cents). A variance of $0.00 after rounding
  is $0. A sub-cent remainder is a variance, not a rounding error — the
  contractor resolves it, the system does not absorb it.

**Worked case.** Lines as first dictated summed to $625.00 against a $700.00
stated total: variance −$75.00. Billy named touch-ups as the plug: $80.00 →
$155.00 (3.875 hrs at $40/hr). Variance $0.00. The regression fixture must
use 3.875 hrs for touch-ups — it must NOT be "fixed" to 4 hrs, which would
total $705.00 and contradict the $700.00 scope total and the delivered PDF.

## 4. Line type and provenance: owner-stated lines

**Decision: define an `owner-stated` line type with its own evidence kind,
label, and review gate. Contractor-stated rates are NOT supplier evidence,
and the design records that honestly instead of hiding it.**

| Field | Contract |
| --- | --- |
| Identity | `costItemId` null, `assemblyId` null (a custom contractor line, as `EstimateLineItemDTO` already allows). `sourceKey` `athena:stated-total:v1:<estimateId>:<clauseIndex>` (idempotent under the existing `@@unique([estimateId, sourceKey])`). `costType` `labor` by default for this path. |
| Price | `unitCost` is the contractor-stated rate; `quantity` is the contractor-stated hours or count; `lineCost = round2(unitCost × quantity)`. The service already accepts custom lines with description + unitOfMeasure + unitCost (`addLineItemInTransaction`); no change to line pricing is needed. |
| Provenance | New additive evidence kind `owner-stated`: `sourceId` = the generation record id + clause index, `sourceDate` = the statement date, `asOfDate` = the statement date, stated by the contractor (user id), stated total and per-line amounts recorded verbatim. The kind records that the price's evidence is the contractor's statement — it is not a supplier price, a retail validation, or a catalog reference, and it must never be presented as one. |
| Label | Every owner-stated line and the estimate total carry the label **"Contractor-stated — confirm before quoting"** in the builder, the estimate list, and the Review step. Customer-facing documents (proposal/invoice PDFs, portal) carry the same label until the review gate below is complete. The label is the D2 mechanism: the claim is shown, labelled, and cannot reach a customer without review. |
| Price-readiness signal | Today a custom line has no supplier material backing, so `deriveLinePriceReadiness` returns `null` and the Price stage counts it under `noSupplierEvidence` — which is how the Crowell run produced "7 lines with no supplier evidence". That count is accurate for catalog evidence and misleading for contractor rates. Extend `LinePriceReadiness` with a distinct `"owner-stated"` state (or an equivalent `pricingBasis` display) so the Price stage shows **"Contractor-stated rate"** for these lines instead of "no supplier evidence". The `null` state keeps its existing meaning for other custom lines. |
| Staleness (D1) | Contractor labor rates go stale at 12 months like other labor rates. `asOfDate` is the statement date; after 12 months the line is `stale` and must be re-confirmed before reuse. No `asOfDate` caps the line at `unverified` (the existing D1 rule). A stated total is a statement about one job on one date; it is never reused as a rate for another job. |

**Review gate (D2).** An owner-stated amount must never appear in a
customer-sendable draft without review. The gate is the existing DES-10-F2
review checklist (`exclusionsReviewedAt` + `priceSourcesReviewedAt`), which
already gates `finalize()`, plus the §3 variance-$0 requirement. Both must
hold before a stated-total estimate can finalize or be sent. The checklist
attestations are deliberately NOT copied on duplicate (§8, `duplicateFromVersion`).

**Materials.** v1 covers labor lines only. Owner-supplied materials are $0
by absence of material lines, as today (Crowell: $0.00 materials). A stated
total that is said to include contractor-supplied materials is out of scope
for v1: the path must ask for clarification rather than silently treating
material dollars as labor. Contractor-supplied material amounts inside a
stated total are an open founder decision (§12).

## 5. Truth Protocol: contractor claims

**Decision: admit the stated total and its lines as contractor claims through
a new user-supplied fact kind, under the existing `unverified` row of the
destination table, with the review gate as the customer-estimate pass
condition.**

Today `UserSuppliedFact` in `app/modules/athena-kernel/claims.ts` has only
`measurement` and `date` kinds — a contractor-stated amount has no fact kind
at all. And "Estimate, customer, and memory sections yield no claims yet."
This design closes both gaps for this path only:

| Item | Contract |
| --- | --- |
| New fact kind | `amount`: `{ kind: "amount", field: "statedTotal" \| "lineAmount", value, sourceId }`, extracted by `extractUserSuppliedFacts` from the contractor's message or the builder field. The stated total is one claim; each line amount is one claim, bound to its clause. |
| Claim state | `unverified` with evidence kind `owner-stated`. It is not `verified` (no independent source exists) and it is not `unverified` reference data (the D2 label differs: "contractor-stated — confirm before quoting", not "unverified — reference data"). The state reuses the existing destination row; the qualifier and the evidence kind carry the distinction. No new `ClaimState` is introduced in v1. |
| Contractor-chat | Downgrade: the draft renders with the qualifier appended and an `AthenaWarning` attached, per the existing `unverified` row. The composer may assert the total and line amounts only with the qualifier. It may never assert a catalog price for these lines (no catalog claim exists to bind). |
| Customer-estimate | Refuse, unless the review gate is satisfied: DES-10-F2 checklist complete AND variance $0. Before that, an owner-stated amount never appears in a customer-facing draft. This is the D2 enforcement for this path, and it must be exercised at the real draft boundary (the existing AIE-004 follow-up: the `customer-estimate` destination is still not wired into the send path — this implementation must wire it for owner-stated claims, not assume it). |
| Derived-total rule | The stated total passes in `customer-estimate` only when every line amount is admitted AND variance is $0 AND review is complete. A total is only as strong as its inputs; here the inputs are contractor-stated, so review is what makes them customer-sendable. This mirrors the existing rule that a total in a customer-facing draft passes only when every other amount assertion matched a `verified` claim — with review standing in for verification for owner-stated inputs. |
| Staleness | `asOfDate` is the statement date. D1 labor staleness (12 months) applies; a stale admitted claim follows the existing destination rules (downgrade in chat, refuse in customer-estimate until re-confirmed). |
| Measurements | Unchanged: a user-supplied measurement repeated plainly passes, per the existing rule. Scope quantities (600 SF, 11 windows, 5 hrs) are measurements, not amounts, and need no qualifier. |

**What the composer may assert.** Only admitted claims, with their
qualifiers, in the destination the draft is headed for. An unadmitted
amount (a total the contractor never stated, a line with no admitted claim)
is invented and refused, exactly as an unadmitted catalog amount is today.
The composer must not present a stated-total estimate as catalog-priced, and
must not present catalog prices for owner-stated lines.

## 6. Cost vs price: the margin flag

**Decision: v1 fixes the signal, not the math. Do not introduce a
labor-only pricing mode in v1.**

The facts, verified in `app/modules/estimate-engine/service.ts` and
`web/src/lib/estimate-price-readiness.ts`:

- `recalculate()` treats every line's `unitCost` as **cost**: `jobCost =
  Σ lineCost`; `totalCost = applyOverhead(jobCost, 0, overheadPct)`;
  `preTaxTotalPrice = sellPrice(totalCost, markup profitPct | targetMargin)`;
  `totalPrice = preTaxTotalPrice + tax`.
- The Crowell estimate was entered at 0% markup, so `totalPrice = jobCost =
  $700.00`, gross profit $0, margin 0%. The Price stage flagged **"Low
  margin"** (`LOW_GROSS_MARGIN_THRESHOLD_PCT = 10`, `isLowGrossMargin`).
  The flag is display-only — it reprices nothing and blocks nothing — but
  it told the contractor his own correctly-priced job was a problem.
- The estimate math is not wrong: $700.00 is the correct total at 0%
  markup. The signal is wrong: for labor-only owner-stated work, the
  contractor's rate IS the price, and the system holds no separate cost
  basis (wage, burden) from which a margin could be computed. Margin is
  undefined from the system's perspective, not zero.

| Change | v1? | Contract |
| --- | --- | --- |
| Suppress the Low-margin badge for stated-total, labor-only estimates; show "Contractor rate — margin not applicable" instead | **Yes** | In the Price stage, when `pricingBasis = stated-total` and every line is an owner-stated labor line, `isLowGrossMargin` is not applied and the badge is replaced by the contractor-rate note. The stored `marginPct` stays 0 in data — no math change, no repricing. Mixed estimates keep the existing flag. |
| Labor-only pricing mode (unitCost treated as sell directly, markup/targetMargin not applied) | **No — deferred** | Treating `unitCost` as sell would change `recalculate()` semantics for every consumer (estimates, proposals, invoices, comparisons). That is a larger, riskier change than this path needs, and v1 does not need it: at 0% markup the total is already correct. Deferred to a follow-up; whether Billy wants a real cost basis recorded (wage + burden) so margin becomes meaningful is an open founder decision (§12). |

**Rationale.** Fix what is actually broken. The Crowell total was right and
the flag was misleading; changing the pricing engine to accommodate one
path's semantics would risk every priced surface in the app. If a cost basis
is ever recorded for contractor labor, the flag can be re-enabled for these
estimates with a real margin — that is the follow-up, not v1.

## 7. Scope-to-lines: reusing scopeItems.ts

**Decision: add a stated-total-aware variant in `scopeItems.ts`; do not
duplicate the module and do not redesign the matcher.**

The stored scope text lives in `Project.simpleScope`. (The `scopeOfWork`
column at `app/prisma/schema.prisma:1247` is on `Proposal`, not `Project` —
implementation must read the project's `simpleScope`, not the proposal's.)
The Crowell scope was already stored there and Athena still built nothing:
the gap is that no path reads stored scope text into lines. The fix is a
read path, not a matcher change — the matcher is not involved in
scope-to-lines at all (it matches catalog candidates; stated-total lines
are created from clauses directly).

`parseScopeItems` (`app/modules/ai-estimate-assist/scopeItems.ts`) cannot be
reused unchanged for this path, for two measured reasons:

1. **It drops quantity-less clauses.** A clause becomes a scope item only
   when it carries its own quantity. In the Crowell scope only items 2
   (~600 SF), 4 (11 windows), and 5 (5 hrs) carry quantities; items 1, 3,
   6, and 7 would be dropped. But the stated total is the anchor, not the
   quantities — a quantity-less clause is still a line (quantity 1, unit
   EA by default), priced from the contractor's per-line numbers.
2. **It splits on commas.** Clauses are separated by semicolons, commas, or
   newlines. The Crowell prose has commas inside clauses ("Deep-clean the
   bathtub, remove heavy surface buildup, and rinse and wipe down the tub")
   — comma-splitting shreds it.

| Rule | Contract |
| --- | --- |
| New function | `parseScopeItemsForStatedTotal` (name provisional; implementation may rename) in `scopeItems.ts`, next to `parseScopeItems`, sharing `extractQuantities`, `dedupeQuantities`, and `normalizeText`. No duplicate quantity-extraction code; the follow-up in #1233's body to dedup `structuredEstimator.ts` copies in favor of `scopeItems.ts` still stands. |
| Splitting | Split primarily on numbered-list markers and newlines (`/^\s*\d+[.)]\s*/m` + `\n`), falling back to semicolons. Do NOT split on commas. A scope written as a numbered list (the Crowell shape) yields one item per number. |
| Quantity-less clauses | Kept as lines: quantity 1, unit EA, with the clause text as the description. The contractor's per-line numbers supply the price; the absence of a quantity never drops a line on this path. |
| Quantities present | Still extracted per clause only (`extractQuantities` per clause, never scope-global — the #1231 beta-item-#4 rule: quantities must never cross from one described item into another). 600 SF, 11 windows, and the 5-hr cap attach to their own clauses only. |
| Matcher | Not consulted for line creation on this path. Part 1's catalog lines are used only if the contractor asks for catalog pricing, which is a different path. The AIE-010 synonym/stopword work is untouched by this design. |

**Scope source precedence.** Stored `Project.simpleScope` first when the
contractor invokes Athena from the project ("Ask Athena" on the scope step);
pasted scope text otherwise. Both feed the same parser. The scope text used
is recorded on the generation record (provenance), so a later reader can see
exactly what the lines were built from.

## 8. Components and data shape

**Decision: a new Athena tool, not an extension of `create-estimate`, and
not a builder-only path.**

| Option | Verdict | Rationale |
| --- | --- | --- |
| New tool `tradeos.athena.tools.estimator.create-stated-total-estimate` | **Chosen** | `create-estimate`'s contract (empty draft, `projectId` + `overheadPct` only) is deliberately minimal and used by other flows; overloading it with a total, lines, and allocation would change its semantics and risk existing callers. A new tool keeps the blast radius small, carries its own input schema and its own `draft_only` compensation policy, and is independently testable. |
| Extend `create-estimate` | Rejected | As above; also, the tool's 5s timeout and empty-draft semantics do not fit a multi-line priced creation. |
| Builder-side path only | Rejected | The builder alone cannot do Truth Protocol claim admission or the matcher-independent scope parsing, and the path must work from Athena chat as well as from the builder's scope step. The builder is a caller of the tool, not the implementation. |

**Components (exact, as they exist on main `979d35fa`):**

| Component | Role in this path |
| --- | --- |
| New tool `tradeos.athena.tools.estimator.create-stated-total-estimate` (`app/modules/athena-tools/estimator/`) | Input: `projectId`, `statedTotal { amount, currency }`, `scopeText?`, `lines[]?` (per-line hours/amounts as supplied), `plugLine?` (clause index + amount, contractor-named only). Permissions `billing.write`, risk `low`, confirmation `contextual`, compensation `draft_only`, timeout 5_000 (same posture as `create-estimate`). It validates the variance before any write and refuses to create when variance ≠ $0. |
| `EstimateEngineService` (`app/modules/estimate-engine/service.ts`) | New service method (e.g. `createStatedTotal`) that runs create + priced scope lines + variance check in one transaction, reusing `addLineItemInTransaction` (custom lines: description + unitOfMeasure + unitCost, `sourceKey` idempotency via `@@unique([estimateId, sourceKey])`) and `recalculate`. No change to line pricing, `recalculate`, or `finalize`. `assertDraft` + `lockEstimateForMutation` apply as today. |
| `scopeItems.ts` (`app/modules/ai-estimate-assist/scopeItems.ts`) | New `parseScopeItemsForStatedTotal` variant (§7). The existing `applyReviewedDraft` scope-line path ($0 custom lines, `buildScopeLineSourceKey`) is the pattern to follow — stated-total lines are priced scope lines through the same Estimate Engine path, not a second apply path. |
| `claims.ts` (`app/modules/athena-kernel/claims.ts`) | New user-supplied fact kind `amount` + owner-stated evidence kind (§5). No change to the measurement/date extractors. |
| `truthprotocol.ts` (`app/modules/athena-kernel/truthprotocol.ts`) | Owner-stated claims ride the existing `unverified` destination row; the review gate is the customer-estimate pass condition (§5). No new `ClaimState`, no change to the decision table in v1. The `customer-estimate` destination must be wired at the real draft boundary for these claims (existing AIE-004 follow-up). |
| `priceReadiness.ts` + `web/src/lib/estimate-price-readiness.ts` | New `"owner-stated"` readiness state (§4) and Low-margin suppression for stated-total labor-only estimates (§6). Display only; no repricing. |
| Composer / `/assist` + builder scope step (`web/src/app/(app)/projects/[id]/estimates/[estimateId]/builder.tsx`) | Callers. The composer invokes the new tool; the builder's scope step passes `Project.simpleScope` + the "Contractor total" field. The builder shows the "Contractor-stated total" label and the variance where the total renders. No bulk-entry UI in v1 (§9). |
| `knowledge-runtime` matcher | Not involved. No change. |

**Data shape (stated-total estimate):**

```ts
StatedTotalEstimate = {
  estimateId: string;            // draft estimate created by the tool
  projectId: string;
  pricingBasis: "stated-total";  // new Estimate column, see below
  statedTotal: {
    amount: number;              // e.g. 700.00
    currency: "USD";
    statedBy: string;            // contractor user id
    statedAt: string;            // ISO date; also the claims asOfDate
  };
  lines: Array<{
    clauseIndex: number;
    description: string;
    quantity: number;            // contractor-stated hours or count
    unitOfMeasure: string;       // HR | EA | SF | ...
    unitCost: number;            // contractor-stated rate
    lineCost: number;            // round2(quantity × unitCost)
    sourceKey: string;           // athena:stated-total:v1:<estimateId>:<clauseIndex>
    plug?: { amount: number; reason: string };  // only when contractor-named
    provenance: { kind: "owner-stated"; statedBy: string; statedAt: string; asOfDate: string };
  }>;
  variance: { stated: number; sum: number; difference: number }; // difference must be 0
  review: { exclusionsReviewedAt: string | null; priceSourcesReviewedAt: string | null };
}
```

**Schema change (the only one).** A new `pricing_basis` text column on
`Estimate` (`pricingBasis`, values `catalog` | `stated-total` | `mixed`,
default `catalog`). It is explicit, queryable, and auditable; derivation
from line sources is fragile for mixed estimates. The migration follows the
authorized process (staging first; production migrations that applied cleanly
on staging are covered by the standing authorization). RLS is unchanged —
the same org scoping as estimates today; no new table, no new role, no
cross-tenant surface. If the migration is deferred, the implementation may
derive the basis at read time from line `sourceKey` prefixes as an interim
rule, but the column is the design's recommendation and the derivation must
be removed when the column lands.

## 9. Limits: what the path does NOT do

Draft only, like `create-estimate`'s `draft_only` policy. The path
explicitly does NOT:

- Send, finalize, or mark ready any estimate. Finalize requires the DES-10-F2
  checklist + variance $0 (§3, §4). Sending additionally requires a linked
  customer with an email (the existing send guard, #1232) — Crowell has no
  email in TradeOS, so a send would fail there regardless.
- Create or change invoices, payments, proposals, contracts, or jobs.
- Reprice, overwrite, or consult catalog prices for these lines. The $75/hr
  `Paint Touchup - Per Hour` reference line and the $185/EA `Window Cleaning
  - Post Construction` line are untouched. No writes to org Costbook tables.
- Invent a total, a plug line, a rate, or an hours figure. Every amount comes
  from the contractor or is refused.
- Provide bulk/paste entry in the builder or a running total while adding
  lines. Those are real gaps found Dec 3, but they are builder improvements,
  not this path; they belong in a separate builder item.
- Introduce a labor-only pricing mode (§6), change `recalculate()` semantics,
  redesign the matcher, or change the AIE-010 synonym work.
- Create empty drafts on failure. The variance check runs before any write;
  a refused creation writes nothing (contrast: the Condo #3 project already
  held four empty $0 drafts #1–#4, origin unknown, possibly failed attempts
  — whether those came from Athena is an open verification question, §12).
- Duplicate lines on retry: `sourceKey` idempotency (`@@unique([estimateId,
  sourceKey])`) means a retried creation reconciles to the existing lines
  instead of doubling them.

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1 1.0,
estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 /
aggregate 0.9375):**

| Fixture | Expected outcome |
| --- | --- |
| Crowell scope + stated total $700.00 | 7 lines, each owner-stated, summing to exactly $700.00; variance $0; pricingBasis `stated-total`; every line labelled "Contractor-stated — confirm before quoting". |
| Crowell scope, lines as first dictated ($625.00) vs stated $700.00 | Variance −$75.00 surfaced; draft creation refused; no lines written. |
| Crowell scope + plug: touch-ups $155.00 | Variance $0.00; plug recorded on the touch-ups line (amount $75.00, contractor-named). |
| Scope with no stated total | Path refuses / asks; no total invented; no draft created on this path. |
| Truth Protocol: owner-stated total, contractor-chat | Downgraded with qualifier + `AthenaWarning`; total renders labelled. |
| Truth Protocol: owner-stated total, customer-estimate, review incomplete | Refused; no owner-stated amount in the draft. |
| Truth Protocol: owner-stated total, customer-estimate, review complete + variance $0 | Passes, labelled; total and lines render with the contractor-stated label. |
| Stated total with contractor-supplied materials claimed | Path asks for clarification; material dollars are not silently treated as labor. |

**Unit / integration tests:**

- Service transaction atomicity: a variance failure rolls back all lines
  (no partial draft with some lines written).
- Idempotency: the same creation retried with the same `sourceKey`s
  reconciles to the existing lines; no duplicates.
- Draft-only enforcement: the tool cannot finalize, send, or create an
  invoice; calling it on a non-draft estimate fails.
- Matcher regression: part 1's ranking tests (PR #1274) stay green — the
  new tool must not change matcher behavior.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths (RLS, migration), stated in the
  implementation PR body, never presented as passed locally.

**Staging acceptance owed after implementation (before any production use):**

1. Run the Crowell scope on staging (project with `simpleScope` set +
   stated total $700) → 7 lines, $700.00, labels visible in builder and
   Review step; `pricingBasis` `stated-total` visible where the total renders.
2. Verify the Low-margin badge does NOT fire on the stated-total labor-only
   estimate, and the "Contractor rate — margin not applicable" note shows
   instead; verify the badge still fires on a catalog-priced low-margin
   estimate (no regression).
3. Verify the Price stage shows "Contractor-stated rate" for the 7 lines,
   not "no supplier evidence".
4. Verify the customer-estimate destination refuses owner-stated amounts
   before review and passes them (labelled) after the checklist + variance
   $0 — exercised at the real draft boundary, not in a unit test alone.
5. Two-tenant check: a stated-total estimate in one org is invisible to the
   other org (same RLS as estimates; no new surface, but verify it).
6. Verify no empty draft is created when the variance check refuses.

## 11. Sequencing

- **Depends on:** nothing on main except the already-merged scope-line
  apply path (#1231/#1233) and the DES-10-F2 review checklist. No hard
  dependency on part 1 (#1274): mode (b) (a catalog-derived split) would
  need the part-1 lines, but this design rejects mode (b) (§3), so
  implementation can proceed in parallel with #1274's merge. Staging
  acceptance of the *catalog-priced comparison* case needs #1274 merged;
  staging acceptance of the stated-total path itself does not.
- **Order:** (1) this design PR (draft, queue owns the merge); (2) after
  design approval, a separate implementation PR behind the repository's
  release controls, with the §8 migration applied on staging first;
  (3) staging acceptance (§10); (4) then production use. No implementation
  code belongs in this design PR.
- **Parallel-safe:** part 1's merge, the #1272/#1273/#1267 queue work, and
  the stated-total implementation do not touch the same files (part 1:
  catalog JSON + eval + knowledge-runtime; this: new Athena tool + claims +
  truthprotocol + price-readiness + one migration). The one shared surface
  is `scopeItems.ts` (§7) — implementation must rebase onto main and keep
  `parseScopeItems` behavior unchanged.
- **Roll back:** disable the new tool (flag or route removal). Drafts already
  created keep their lines, labels, and `pricingBasis`; the variance and
  review gates already recorded on them remain enforced by `finalize()`.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Margin flag suppression vs a real cost basis (§6) | v1 suppresses the Low-margin badge for stated-total labor-only estimates. If Billy wants margin to be meaningful, record a true labor cost basis (wage + burden) for contractor labor — that is a product decision, not an implementation detail. **Open founder decision.** |
| Plug-line policy (§3) | Allow a plug only when contractor-named and labelled, as in the Crowell case. Confirm with Billy that a standing plug mechanism is acceptable, or require per-line amounts to sum exactly with no plug. **Open founder decision.** |
| Labor-only pricing mode (§6) | Defer. Revisit only if a cost basis is recorded or if 0%-markup totals cause problems downstream (proposals, invoices). **Open founder decision.** |
| Contractor-supplied materials inside a stated total (§4) | Out of scope for v1; the path asks for clarification. Decide whether owner-stated material amounts are ever allowed, and what evidence they would need. **Open founder decision.** |
| Automatic extraction of the stated total from scope text (§2) | Extraction proposes; the contractor confirms. Confirm with Billy that the confirmation step is acceptable, rather than fully automatic extraction. **Open founder decision.** |
| `pricingBasis` column vs read-time derivation (§8) | Column (migration) is recommended; derivation is the interim fallback only. The migration follows the authorized process; no founder decision needed beyond the normal path. |
| Four empty $0 drafts on the Condo #3 project (§9) | Verify whether failed Athena attempts create empty drafts. If so, that is a separate defect (drafts must not be created on failure) — file it; do not fold it into this implementation. |
| `customer-estimate` destination wiring (§5) | The destination is still not wired into the send path (AIE-004 follow-up). This implementation must wire it for owner-stated claims and prove it at the real draft boundary; do not assume it. |
| Scope-text parsing fragility (§7) | Numbered-list/newline splitting covers the Crowell shape. Free-form prose scopes (no numbers, no newlines) may parse poorly; the implementation must surface the parsed clauses for contractor confirmation rather than silently accepting a bad parse. |
| Mixed estimates (`pricingBasis = mixed`) | Defined for completeness; v1 creates only pure `stated-total` estimates. Mixing catalog-priced and owner-stated lines in one estimate needs its own per-line basis display — out of scope for v1, do not build it. |

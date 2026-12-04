---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Customer-estimate send-path check design (AIE-004 follow-up)

## 1. Problem and approved flow

The Truth Protocol decision table exists (`app/modules/athena-kernel/truthprotocol.ts`):
an `unverified` or `stale` amount refuses in a `customer-estimate` destination.
But the kernel calls the verifier only for `contractor-chat` today. The repo
docs disclose this as the open AIE-004 follow-up: "wiring the customer
destination into the estimate/proposal send path is a disclosed follow-up,
since the kernel has no customer-draft call site today and
`applyReviewedDraft` is human-reviewed"
(`docs/athena/roadmap/aiq-intelligence.md`, AIE-004 row; design
`docs/athena/roadmap/aie-003-evidence-contracts-design.md` §5).

PR #1276 (merged, on main) proved the pattern at the proposal-send boundary
— but only for stated-total proposals: `assertOwnerStatedSendGate` in
`app/modules/proposals/service.ts` returns early unless
`estimate.pricingBasis === "stated-total"`. A catalog estimate skips the gate
entirely. The comment in the code says so: "Catalog proposals skip this gate
entirely."

**The gap, stated plainly.** Today a proposal built from a catalog-priced
estimate can be sent to a customer with no check at all on whether its
amounts are verified, unverified, stale, or invented. The chat-side gate
cannot catch it: the amounts in the draft were never asserted by the model
in a chat draft — they were matched by the deterministic matcher, applied
through human review, or typed by hand in the builder. None of those paths
calls the verifier. D2 ("unverified amounts must never appear in a
customer-facing estimate draft without review") is therefore unenforced on
the only path that actually reaches a customer.

**Approved flow** — the contractor builds an estimate by any existing path
(catalog-matched, stated-total, mixed, or hand-entered) → reviews it under
the existing DES-10-F2 checklist → sends the proposal → the send boundary
rebuilds the estimate's amount claims from the record, verifies them for the
`customer-estimate` destination, and either passes the send (verified
amounts untouched, unverified/stale amounts labelled) or refuses the whole
send with the offending lines named. Nothing is sent, finalized, invoiced,
or paid by the gate itself (§9).

This design is the work behind the accepted Idea "Let Athena estimates flow
into customer drafts" (idea_26f34fca65b44e7da1acd04a9f5e8568): verified amounts
move straight into a draft instead of stopping as chat output, and unverified
or stale amounts are held for review under the December 2 D1/D2 rules.

## 2. Boundary: where the check is enforced

**Decision: proposal send is the enforcement boundary. The same unified
gate also runs in `acceptOffline` and `resend` in v1. Nothing else is
gated in v1.**

| Call site | Gated in v1? | Rationale |
| --- | --- | --- |
| `ProposalsService.send()` (`app/modules/proposals/service.ts`) | **Yes — primary** | The single customer-receipt boundary, proven by #1276. Every estimate path (catalog, stated-total, mixed, hand-entered, `applyReviewedDraft`) reaches a customer through this method. One enforcement point keeps the refusal semantics auditable instead of scattered across callers. The gate runs after the recipient guard and before any mutation, so a refusal sends nothing (the #1276 ordering). |
| `ProposalsService.acceptOffline()` (draft → accepted) | **Yes** | **Bypass found by this design.** `acceptOffline` flips a draft proposal straight to "accepted" and never calls the send gate — an unreviewed stated-total proposal can already be recorded as accepted offline today, and a catalog proposal with unchecked amounts likewise. A customer acceptance of unchecked numbers is worse than a send, not better: the customer has agreed to numbers that were never verified. The gate runs before the status flip, same 409 refusal, no acceptance recorded. |
| `ProposalsService.resend()` (sent/viewed → sent) | **Yes** | The proposal was already gated at first send, but the estimate can change between send and resend: the estimate may still be in draft status (send does not finalize it), lines can be edited, and the PDF renders estimate lines live from the estimate (`getPdf` → `proposalGenerator.generateProposal` with the estimate id). A resend can therefore show amounts that were never gated. Re-running the same gate is cheap and closes the window. |
| `tradeos.athena.tools.estimator.create-estimate` | **No** | It creates an EMPTY draft (`projectId` + `overheadPct` only). There are no amounts to check. Gating creation would refuse empty drafts for no reason. |
| `structuredEstimator.applyReviewedDraft` | **No in v1** | Already human-gated per line: the reviewer explicitly accepts, rejects, or leaves pending each suggested line, and only accepted lines apply. A verifier refusal here would second-guess a human acceptance with a check that lacks the review context. The missing piece is that the reviewer never sees claim states (AIE-029 evidence UI is partial) — surfacing claim tags in the review UI is the follow-up, not a second gate. The send gate remains the backstop for anything the review let through. |
| `EstimateEngineService.finalize()` (draft → ready) | **No in v1** | Finalize already carries the review attestation: the DES-10-F2 checklist (`exclusionsReviewedAt` + `priceSourcesReviewedAt`) gates it, and the stated-total variance gate sits there too. Finalize is the *review* step; send is the *claim verification* step. Two gates with overlapping refusal surfaces would diverge in wording and behavior; one enforcement point is auditable. Residual risk, stated not hidden: a finalized ("ready") estimate with unverified amounts is customer-sendable in the narrow sense that the contractor can attempt a send — but the send gate refuses at that moment, so no customer ever sees it. |
| `ProposalsService.duplicate()` | **No** | Creates a fresh draft. A draft is not customer-facing; the copy is gated at its own send. |
| Portal accept / `markViewed` / `reject` | **No** | All require status `sent` (or `viewed`), so the proposal already passed the send gate at the last transition — but the gate at the transitions is not enough on its own (see the verified-snapshot requirement below): `getPdf` renders the estimate's lines live, so an estimate edited after send changes what the customer sees on the next read without any gate. |

**Verified snapshot (v1, required).** At each gated transition (`send`, `acceptOffline`, `resend`) the gate freezes the verified amounts — every line amount with its claim state/label, the total, and the proposal-level amounts as checked — and customer-visible reads (`getPdf`, the portal proposal view) render that snapshot, not the live estimate lines. An estimate edit after send is invisible to the customer until a re-gated `resend` freezes a new snapshot. The snapshot's storage shape is an implementation decision: it may persist with the proposal (a schema addition, which qualifies §8's "no schema change") or reuse an existing persisted record — the implementation PR states the shape, and the §10 acceptance proves the read path renders the snapshot. The gate does not ship without it: without the snapshot, the read path re-opens the exact bypass the gate exists to close.

**Verification item for implementation.** The design's boundary claim rests
on proposal send being the only customer-receipt path. Verified by grep for
this design: the customer portal routes carry no estimate references (the
portal shows proposals, not estimates), and estimate amounts reach a customer
only through the proposal PDF / portal proposal view. Implementation must
re-verify this against the live code (including any estimate PDF share or
direct estimate email path added since this design was written). If a second
customer-receipt path exists, it joins the gate in the same PR or is filed
as a follow-up with a named owner — it must not be left silently ungated.

**Ordering inside `send()`.** The gate runs after `assertSendRecipient`
(the existing #1232 guard) and before the status flip, in the same position
`assertOwnerStatedSendGate` occupies today. A malformed draft still reports
its own defect first; a refused send writes nothing — no status change, no
`sentAt`, no delivery event, no `ProposalSent` event.

## 3. Claim rebuilding at send time

**Decision: rebuild the estimate's amount claims from the record at send
time, in a new function (e.g. `buildSendClaimsForEstimate`), reusing
`deriveClaimState` and the existing evidence kinds. The kernel's chat-time
claims are not reused — they describe a chat draft, not the stored
estimate.**

The kernel's claims exist at chat time, attached to a generation record.
At send time there is no generation record and no provider section. The
service must rebuild claims from the estimate record itself: each line's
amount, its price source, and that source's provenance. The existing
`deriveClaimState` rules then decide each claim's state — the send gate
adds no new claim states and no new evidence kinds in v1.

| Line kind (resolved in this order) | Claim source | Resulting state |
| --- | --- | --- |
| 1. Stated-total estimate (`pricingBasis === "stated-total"`) | Existing #1276 rebuild: owner-stated claims rebuilt from the estimate record (one per line amount, one for the stated total, bound to their clauses). Reused unchanged. | `unverified` (owner-stated), `stale` after 12 months; passes labelled only under the review gate (§5). |
| 2. Catalog-backed line (`costItemId` / `assemblyId` set) | Resolve the DB catalog row (CostItem → linked Material/LaborRate; Assembly → its items) and read its provenance: `provenanceStatus`, `sourceDate` / `asOfDate`, `priceKind` by unit (HR/day → labor, else material). Evidence kind `org-record` for an org row, `knowledge-reference` for a vendored/KE reference row. **Before accepting the row as the claim source, compare the line's current `unitCost` to the catalog row's current price: a mismatch is drift → kind 4 treatment below, never a kind-2 pass. Kind 2 accepts only an amount that still equals its catalog source** — kinds resolve in this order, so without this check kind 4 could never be reached. | `verified` only when the evidence is `documented` + fresh + dated (existing Rule 5). A knowledge-reference row caps at `unverified` ("reference data, confirm before quoting") by construction — reference-catalog amounts can never be `verified`, however fresh they are. A row with provenance ≠ `documented`, or with no `asOfDate`, caps at `unverified` ("no recorded source/date"). D1 staleness applies: material price older than 90 days, labor rate older than 12 months → `stale`. A deleted or unresolvable catalog row yields **no claim** → Gate 1 refuse (below). |
| 3. Line with no catalog reference (manual custom line, scope line, hand-entered price) | **Contractor-stated amount.** Evidence kind `owner-stated`, exactly as #1276. The contractor typed the price; the contractor is the source. | `unverified`, D2 label "Contractor-stated — confirm before quoting"; passes labelled only under the review gate (§5). This is the correct treatment of the Crowell ESTIMATE #5 lines (all 7 hand-entered custom lines): they are contractor-stated, not catalog prices, and the send gate must treat them as such. |
| 4. Catalog-backed line whose current `unitCost` ≠ the catalog row's current price (**drift**) | Treated as kind 3 (contractor-stated), not kind 2. The contractor edited the price after application; the draft amount no longer matches any catalog claim. | The refusal names the line and says its price no longer matches its catalog source. The contractor restores the catalog price or re-enters the amount as contractor-stated. No silent conversion, no auto-repricing — silently changing a price's provenance would launder an unverified edit into a catalog price. |

**Gate 1 at send time (no claim → refuse).** A line whose amount has no
admitted claim is refused, never silently rendered — the same rule as the
kernel's Gate 1. That covers: a catalog row deleted after the line was
applied, a line whose `costItemId`/`assemblyId` points at a row in another
org (tenant check: a row stamped with another org is dropped, per
`resolveRowTenant`), and a line with no price source at all that is not
contractor-stated (impossible by construction — kind 3 covers it — but the
rule stands as the fail-closed default).

**What the gate verifies (the draft text).** The verified text must match
what the customer actually sees: the estimate lines (description + line
amount, in sort order) and the total, rendered exactly as the proposal PDF
renders them (same order, same `round2` cents). Plus the proposal-level
amounts the document shows:

- `finalPrice`: must equal the estimate's current `totalPrice` at send;
  a mismatch is drift → refuse. (Finalize pushes `totalPrice` into
  proposals where `finalPrice` is null; a contractor-entered `finalPrice`
  that disagrees with the estimate total is a drifted proposal.)
- `priceLow` / `priceHigh` when the proposal shows a range: range
  endpoints are contractor-stated amounts (kind 3 treatment — label +
  review gate). A range hides the line detail, but the endpoints are still
  asserted amounts.
- Proposal allowances (`description` + `amount`): contractor-entered
  amounts, kind 3 treatment. (Selections carry no amounts.)
- `showLineItemDetail = false` does not change verification: the lines are
  still verified (the total is only as strong as its inputs), but labels
  render on the amounts shown (total, range) rather than on hidden lines.

**Resolution mapping is an implementation proof obligation.** The line →
catalog-row mapping crosses two catalogs (the DB CostItem/Assembly tables
and the vendored knowledge-runtime JSON the matcher searches). This design
specifies the resolution order and the fail-closed defaults; it does not
assert a mapping it has not verified. Implementation must prove, with a
test per line kind, that each kind resolves to the evidence stated above —
`costItemId`/`assemblyId` joins, `sourceKey`-encoded targets from
`applyReviewedDraft`, and vendored-JSON identity where a line names a KE
item — and must report the measured verified/unverified split across the
current corpus as a finding (not a blocker): if most catalog lines resolve
to `unverified` for lack of provenance, the gate will require checklist
review on most sends until catalog provenance improves (AIE-006 registry).
That strictness is the point of the gate, not a bug — but Billy should see
the number before it lands.

**Staleness re-derivation.** Claim states are re-derived at send time from
evidence `asOfDate` / `expiresAt`, exactly as the kernel re-derives at
response time: a claim that was `verified` when the draft was built and has
since expired re-derives `stale` at send. The send gate never trusts a
stale state recorded at draft time.

## 4. Behavior on violation: refuse the whole send

**Decision: refuse the whole send (409, nothing sent). The refusal names
each offending line, its reason, and what fixes it. Rejected: strip/hold
lines, warn-only send.**

| Option | Verdict | Rationale |
| --- | --- | --- |
| Refuse the whole send (409) | **Chosen** | The §5.2 precedent: "Refusal, not silent redaction: a contractor must not receive a draft that quietly dropped the number they asked for." The same holds at the customer boundary, more strongly — a proposal that silently drops a line misrepresents the scope and the price the contractor approved. A 409 with the offending lines named is diagnosable, retryable, and auditable: the contractor fixes the lines (restore a catalog price, complete the review, re-confirm a stale price) and re-sends. The #1276 gate already refuses this way; the general gate keeps the same shape so every refusal reads the same. |
| Hold/strip the offending lines and send the rest | **Rejected** | The customer would receive a partial proposal — a different scope and a different total than the contractor approved — with no signal that anything was held. The held lines would need a second send, a second acceptance, and a reconciliation the product has no flow for. |
| Send with a warning only | **Rejected** | D2 forbids it: an unverified amount must never appear in a customer-facing draft without review. A warning the contractor can click past is not a review. |
| Refuse only the offending lines' amounts (send the proposal with those amounts blanked) | **Rejected** | Same as stripping, with a blank where a price should be — worse, because the customer sees a broken document instead of no document. |

**Refusal content.** The 409 names, per offending line: the line
description, the reason (no claim / unverified without review / stale
without re-confirmation / drifted from catalog / conflicting), and the fix
("restore the catalog price", "complete the price-sources review",
"re-confirm the price", "re-enter as a contractor-stated amount"). Refused
assertions are recorded as parsed subject + value tokens only, never as
draft sentences (the Gate 3 ledger rule). The refusal is also recorded as a
proposal activity event so a later reader can see the send was attempted
and refused, and why — a silent 409 with no record would look like the
contractor never tried.

**Same behavior at every gated call site.** `acceptOffline` refuses with
the same 409 and records no acceptance. `resend` refuses with the same 409
and leaves the proposal in its previous sent/viewed state (it does not
un-send the earlier, already-gated send).

## 5. What "reviewed" means, and what "labelled" means

**Decision: the DES-10-F2 checklist is the review gate for catalog
estimates too — the same checklist, no second one. Verified amounts pass
without review; unverified/stale amounts pass labelled only when the
checklist is complete; conflicting, unknown, and no-claim amounts refuse
even after review.**

The checklist (`exclusionsReviewedAt` + `priceSourcesReviewedAt`) already
gates `finalize()` for every estimate. Its "price sources reviewed"
attestation is precisely the contractor confirming the price sources —
there is no second, different review to invent. A second checklist would
double-attest the same thing and drift out of sync with the first.

| Claim state at send | Checklist incomplete | Checklist complete |
| --- | --- | --- |
| `verified` | Pass untouched | Pass untouched (review not needed — the amount is verified) |
| `unverified` (reference data) | **Refuse** | Pass, **labelled** "unverified — reference data, confirm before quoting" (`UNVERIFIED_REFERENCE_LABEL`) |
| `unverified` (contractor-stated / owner-stated) | **Refuse** | Pass, **labelled** "Contractor-stated — confirm before quoting" (`OWNER_STATED_LABEL`) — the #1276 rule, unchanged |
| `unverified` (no recorded source/date) | **Refuse** | Pass, **labelled** with the reason ("no recorded source/date") |
| `stale` | **Refuse** | Pass, **labelled** with the stale reason ("price older than 90 days" / "rate older than 12 months") — **only when the line amount still equals the catalog's current amount**. A moved catalog price refuses as drifted (§3 kind 4), not as stale: the contractor is not re-confirming a price the catalog no longer states. |
| `conflicting` | **Refuse** | **Refuse** — review cannot bless a disputed price; neither disputed value is assertable. The refusal presents both values with their sources, no winner selected (§5.2). |
| `unknown` / no claim | **Refuse** | **Refuse** — review cannot bless a price with no source. |

**"Labelled" must render where the customer looks.** A label that exists
only in a server log is not a label. Unverified/stale amounts that pass
after review render with their D2 label in the proposal PDF (via
`proposal-generator`) and in the customer portal proposal view, next to
the amount — the same tag form the chat renderer uses (`[claim:
unverified — reference data, confirm before quoting]`), adapted to the
document's typography. Labelling is in scope for the implementation PR
(bounded UI work in the PDF generator + portal view): "passes labelled"
without a rendered label is a D2 violation, so the gate must refuse
unverified amounts until the label renders. If the label cannot be built
in the same PR, the gate lands refuse-only first and labelling follows —
that sequencing is a founder decision (§12), not an implementation shortcut
to be taken silently.

**Review freshness (v1: none).** v1 does not expire the checklist: a
complete checklist counts however old it is. The timestamps exist
(`exclusionsReviewedAt`, `priceSourcesReviewedAt`), so a freshness rule
(e.g. a price-sources review older than the D1 window does not count) can
be added later. Whether a months-old review still counts as "reviewed"
for a stale price is an open founder decision (§12) — this design does not
invent the rule. **Edit after review (disclosed, not fixed in v1).** The
timestamps change only when a caller sends an explicit
`exclusionsReviewed` / `priceSourcesReviewed` flag
(`estimate-engine/service.ts`: pricing-only PATCHes never disturb the
checklist) — so a contractor can complete the checklist and then edit a
line or an allowance, and the checklist still counts as complete at send.
v1 accepts that: the send gate re-derives every claim from the current
amounts (§3 staleness re-derivation), so an edit changes the claim state,
but the review attestation itself is not invalidated by the edit. Whether
a line/allowance edit after review must invalidate the checklist is an
open founder decision (§12) — this design records the hole rather than
inventing the invalidation rule.

## 6. Derived totals and proposal-level amounts

**Decision: a total passes only when every input passes; the total carries
the weakest input's label. `finalPrice` must equal the estimate total at
send. Range endpoints and allowances are contractor-stated claims.**

- **Derived-total rule (§4.3, applied at send).** The estimate total is a
  derived claim: it passes in `customer-estimate` only when every line
  amount passes under §5. One refused line refuses the total (and therefore
  the send — §4). One labelled line labels the total with the weakest
  input's label (weakness order per §4.3: a `verified` total with one
  `unverified` input is an `unverified` total). Overhead, markup, and tax
  are arithmetic on the lines, not separate claims — they ride the total's
  derived state.
- **`finalPrice` drift.** `finalize()` pushes the estimate `totalPrice`
  into linked proposals where `finalPrice` is null; a contractor may also
  enter `finalPrice` directly. At send, when `finalPrice` is present
  (non-null), it must equal the estimate's current `totalPrice` (after
  `round2`). A mismatch is drift — the proposal's headline price disagrees
  with the estimate it was built from — and the gate refuses with that
  reason. The contractor re-finalizes or corrects the price and re-sends.
  A null `finalPrice` — a range-only proposal — has no headline price to
  compare; the range endpoints are verified as their own claims (below)
  and the equality rule does not apply.
- **Price ranges.** When the proposal shows `priceLow` / `priceHigh`
  instead of (or in addition to) `finalPrice`, the endpoints are asserted
  amounts and are verified as their own claims. Range endpoints are
  contractor-entered, so they are contractor-stated amounts (kind 3, §3):
  labelled, review-gated. A range does not hide an unverified line behind
  two contractor numbers.
- **Allowances.** Proposal allowances (`description` + `amount`) are
  contractor-entered amounts shown to the customer: kind 3 treatment
  (labelled, review-gated). Selections carry no amounts and need no claim.
- **No linked estimate.** When `estimateId` is null, the line section is
  empty — but the gate still runs: range endpoints and allowances are
  contractor-stated amounts (kind 3, §3), labelled and review-gated. A
  proposal with no estimate and no proposal-level amounts passes with
  nothing to check; a proposal with a range or an allowance is verified
  on those amounts.
- **Hidden line detail.** `showLineItemDetail = false` changes what the
  customer sees, not what the gate verifies: the lines are still verified
  (the total is only as strong as its inputs), and labels render on the
  amounts shown (total, range endpoints) rather than on hidden lines.

## 7. Unifying with the stated-total gate

**Decision: replace `assertOwnerStatedSendGate` with one unified send
gate (e.g. `assertSendGate`) in `proposals/service.ts`. The #1276 code is
reused as the stated-total branch, not duplicated and not left beside a
second gate.**

| Option | Verdict | Rationale |
| --- | --- | --- |
| One unified gate, dispatching on pricing basis | **Chosen** | One enforcement point, one refusal shape, one call site per transition. The stated-total branch is the #1276 rebuild + `ownerStatedGate` verification, moved intact into the unified gate; the catalog branch is the §3 rebuild. The #1276 tests keep passing — they become the stated-total branch's tests. Two gates would drift apart in wording, ordering, and coverage (the `acceptOffline` bypass exists precisely because the gate was added to one method and not the others). |
| Keep `assertOwnerStatedSendGate` and add a second catalog gate | Rejected | Two gates, two refusal shapes, and every new customer-receipt path would need to remember to call both. The bypass in `acceptOffline` would recur. |
| Move the gate into the kernel (`verifyDraftClaims` call site) | Rejected | The kernel has no customer-draft call site — that is the disclosed AIE-004 gap. The gate belongs at the service boundary that owns the customer transition (`proposals/service.ts`), calling the pure verifier (`verifyDraftClaims`) with claims rebuilt from the record. The verifier gains only the reviewed-gate exception specified in §8; it does not gain new claim states. |

**Call sites (v1).** `send()`, `acceptOffline()`, `resend()` — each calls
the unified gate after the recipient guard and before any mutation. The
gate is a private method on `ProposalsService` (same placement as
`assertOwnerStatedSendGate` today), taking the proposal row + `orgId` and
loading the estimate + lines itself, so no caller can forget to pass the
estimate in.

**What stays from #1276.** The owner-stated claim rebuild
(`buildOwnerStatedFacts`), the `ownerStatedGate` option
(`reviewComplete` + `varianceZero`), the labelled-pass warning
(`truth_protocol_owner_stated_label`), the variance-$0 finalize gate, and
the `statedTotal`/`pricingBasis` columns are all reused unchanged. The
unified gate adds the general branch around them; it does not rewrite them.

## 8. Components and data shape

**Decision: a service-level gate in `proposals/service.ts` that calls the
pure verifier with one specified decision-table extension (below). No
migration, no schema change, no new claim state.**

| Component | Role in this path |
| --- | --- |
| `truthprotocol.ts` (`app/modules/athena-kernel/truthprotocol.ts`) | **One decision-table extension, specified here.** `verifyDraftClaims` already supports the `customer-estimate` destination and the `ownerStatedGate` option — but its `customerBlocked` rule refuses every `unverified`/`stale` claim that is neither user-supplied nor owner-stated-gated (`truthprotocol.ts:1105-1111`), and the derived-total rule refuses a total with any unverified input unless every amount is owner-stated-gated. A reviewed catalog amount (evidence `org-record` / `knowledge-reference`) would therefore refuse even with the checklist complete, and the §5 pass-labelled rules could not be implemented. The implementation PR adds a `reviewedGate` option mirroring `ownerStatedGate`: a reviewed `unverified`/`stale` catalog amount passes labelled when (a) the DES-10-F2 checklist is complete and (b) the line amount still equals the catalog row's current amount (drift refuses instead, §3 kind 4). No new `ClaimState`; the extension is one additional exception in the `customerBlocked` / `totalRefused` conditions, with the same labelled-pass warning shape as the owner-stated warning. The §10 fixtures (KE-reference line passes labelled after review; stale passes labelled when unchanged) are the acceptance for this extension. |
| `claims.ts` (`app/modules/athena-kernel/claims.ts`) | New `buildSendClaimsForEstimate` (name provisional): per-line resolution (§3 kinds 1–4), evidence assembly from catalog rows, `deriveClaimState` reuse. No change to `buildClaims`, `extractUserSuppliedFacts`, or the chat-time section builders. |
| `proposals/service.ts` (`app/modules/proposals/service.ts`) | Unified `assertSendGate` (§7), called from `send()`, `acceptOffline()`, `resend()`. The only service change. No change to `create`, `update`, `duplicate`, or the delivery-event recording (the gate's refusal is recorded as a proposal activity event, §4). |
| Verified snapshot (§2) | Frozen at each gated transition; rendered by `getPdf` + the portal proposal view instead of the live estimate lines. Storage shape decided at implementation (§2). |
| `estimate-engine/service.ts` | **Read-only.** The gate loads the estimate + lines through the existing reads. No change to `recalculate`, `finalize`, or the DES-10-F2 checklist — finalize keeps its review-attestation role (§2). |
| `proposal-generator` (`app/modules/proposal-generator/service.ts`) + customer portal proposal view | Label rendering (§5): the D2 label next to any labelled amount in the PDF and the portal view. Bounded UI work, in scope for the implementation PR. |
| `structuredEstimator` / `create-estimate` / `update-estimate` tools | **No change in v1** (§2). |
| `knowledge-runtime` matcher | **No change.** The gate verifies what the matcher produced; it does not re-match or re-rank. |

**Data shape (send-gate input / verdict):**

```ts
SendGateInput = {
  proposalId: string;
  estimateId: string | null;      // null → no estimate lines to check; the gate still verifies proposal-level amounts (range endpoints + allowances, §6) as contractor-stated claims. A null estimateId never passes the whole gate on its own.
  orgId: string;
  lines: Array<{
    lineId: string;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitCost: number;             // current line price
    lineCost: number;
    costItemId: string | null;
    assemblyId: string | null;
    sourceKey: string | null;     // reviewed-line target encoding, where present
    pricingBasis: "catalog" | "stated-total" | "mixed";
  }>;
  proposalAmounts: {
    finalPrice: number | null;
    priceLow: number | null;
    priceHigh: number | null;
    allowances: Array<{ description: string; amount: number }>;
  };
  review: { exclusionsReviewedAt: string | null; priceSourcesReviewedAt: string | null };
}

SendGateVerdict = {
  verdict: "passed" | "refused";
  perLine: Array<{ lineId: string; claimId: string | null; state: ClaimState; label: string | null }>;
  total: { state: ClaimState; label: string | null };
  refused: Array<{ lineId?: string; subject: string; value: string; reason: string; fix: string }>;
  checkedAt: string;
}
```

**Schema change: none, except the verified snapshot (§2).** Labels are render-time (PDF/portal), the review
timestamps already exist, and the gate's verdict is recorded as a proposal
activity event (existing table), not a new column. The verified snapshot (§2) may need persisting with the proposal — if the implementation stores it as a new column/table, that is the design's one schema addition, stated in the implementation PR. If implementation finds
a label needs persisting (e.g. the PDF is generated asynchronously from
stored data), that persistence is an implementation detail to be decided
then.

## 9. Limits: what the gate does NOT do

The gate sits at send. It explicitly does NOT:

- Send, finalize, or mark ready any estimate or proposal. Finalize keeps
  its existing rules; sending still requires the contractor to press send
  (and the recipient guard, #1232). **Wiring creates a check, not an
  automatic send.** There is no path on which a review completion
  auto-sends a proposal.
- Create or change invoices, payments, contracts, jobs, or customer
  financial records. No invoice, payment, or customer financial record is
  touched by this path.
- Reprice, overwrite, or consult catalog prices for any line. The gate
  reads the catalog row's current price only to detect drift (§3 kind 4);
  it never writes a new price into the estimate. No writes to org Costbook
  tables.
- Invent a price, a claim, a review attestation, or a label. Every amount
  comes from the estimate record or the catalog row; every label comes
  from `deriveClaimState`.
- Change `applyReviewedDraft`, the matcher, `deriveClaimState`, or the
  kernel's contractor-chat verification. The decision table gains only the
  reviewed-gate exception specified in §8. The chat
  path is untouched.
- Add a second review checklist, expire the existing checklist, or change
  the DES-10-F2 finalize gate.
- Verify amounts the customer never sees (internal cost fields, overhead
  inputs). The gate verifies the customer-facing document's amounts and
  nothing else.
- Create empty drafts or proposals on failure. A refusal writes nothing
  except the refusal activity event (§4).

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1 1.0,
estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 /
aggregate 0.9375):**

| Fixture | Expected outcome |
| --- | --- |
| Verified catalog estimate (documented + fresh org rows) → send | Passes; no labels; no refusal. |
| KE-reference line (unverified-legacy) → send, checklist incomplete | Refused; line named; nothing sent. |
| KE-reference line → send, checklist complete | Passes; line labelled "unverified — reference data, confirm before quoting" in the rendered document. |
| Stale material price (older than 90 days) → send, checklist incomplete | Refused. |
| Stale material price → send, checklist complete, amount unchanged from catalog | Passes, labelled with the stale reason. |
| Stale material price → send, checklist complete, catalog price moved since the draft | Refused as drifted (not as stale). |
| Catalog line edited after application (unitCost ≠ catalog price) → send | Refused as drifted; refusal says the price no longer matches its catalog source. |
| Line with deleted/unresolvable catalog row → send | Refused (Gate 1: no claim). |
| Total with one unverified input, checklist complete | Total passes, labelled with the weakest input's label. |
| Total with one unverified input, checklist incomplete | Refused. |
| `finalPrice` present and ≠ estimate total at send | Refused as drifted. `finalPrice` null with a verified range → range endpoints verified, no drift refusal. |
| Price range (`priceLow`/`priceHigh`) → send, checklist complete | Endpoints pass labelled as contractor-stated. |
| Proposal with no linked estimate, range + allowance → send, checklist complete | Endpoints + allowance pass labelled as contractor-stated; checklist incomplete → refused. |
| Allowance amount → send, checklist complete | Passes labelled as contractor-stated. |
| Stated-total regression (Crowell scope + $700, #1276 fixtures) | Unchanged behavior: refuse pre-review, pass labelled post-review + variance $0. |
| `acceptOffline` with an unreviewed catalog estimate | Refused; no acceptance recorded. |
| `resend` after the estimate lines were edited post-send | Re-gated; refuses if the edited amounts are unverified without review. |

**Unit / integration tests:**

- Gate atomicity: a refusal changes no status, writes no `sentAt`, records
  no delivery event and no `ProposalSent` event (only the refusal activity
  event, §4).
- Idempotency: a refused send retried after the fix passes; a refused send
  retried without a fix refuses again with the same reason.
- Tenant isolation: a line resolving to a catalog row in another org yields
  no claim (refuse), never the other org's price.
- The #1276 stated-total tests keep passing — the unified gate's
  stated-total branch is the same code, moved.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths (RLS, migration — none in this PR),
  stated in the implementation PR body, never presented as passed locally.

**Staging acceptance owed after implementation (before any production use):**

1. A staging catalog-priced proposal with verified org rows sends cleanly;
   the PDF shows no labels.
2. A staging proposal with a KE-reference line refuses before review
   (409, nothing sent, refusal names the line) and passes labelled after
   the DES-10-F2 checklist is complete — label visible in the PDF and in
   the customer portal proposal view.
3. A staging proposal with a stale price refuses before review and passes
   labelled after review with the amount unchanged; changing the catalog
   price first makes the send refuse as drifted.
4. A staging `acceptOffline` on an unreviewed estimate refuses; a staging
   `resend` after a line edit re-gates.
5. Two-tenant check: a proposal in one org cannot send with another org's
   catalog prices (refuse, never the other org's amounts).
6. No empty draft or proposal is created by a refused send; the refusal
   activity event is visible on the proposal.
7. The measured verified/unverified split across the staging corpus is
   reported (§3) so the strictness is seen before production use.
8. A staging proposal sent, then its estimate edited, still shows the
   gated amounts in the portal/PDF until a re-gated resend; after resend
   it shows the new amounts (verified snapshot, §2).

## 11. Sequencing

- **Depends on:** #1276 (merged) — the unified gate reuses its
  owner-stated rebuild, `ownerStatedGate` option, and send-boundary
  placement. No dependency on #1274 (catalog lines) except that staging
  fixtures may use them. No migration, no schema change.
- **Order:** (1) this design PR (draft, queue owns the merge); (2) after
  design approval, a separate implementation PR behind the repository's
  release controls; (3) staging acceptance (§10); (4) then production use.
  No implementation code belongs in this design PR.
- **Parallel-safe:** the AIE-011 document-intelligence implementation
  lane (running in parallel, per merged design #1269) touches document
  ingestion/search, not the proposal send path, the claim rebuild, or the
  PDF label rendering — verify disjointness at implementation time by
  re-running the overlap search; if the AIE-011 lane lands first, rebase
  onto main. The #1267 (ABC capacity guard) and #1148 (Figma drift audit)
  queue work touches neither the send path nor `docs/athena/roadmap`.
- **This design IS the Idea's work.** The accepted Idea "Let Athena
  estimates flow into customer drafts" is satisfied by this design +
  its implementation + staging acceptance — not by this design alone.
  Do not mark the Idea done when this design merges.
- **Roll back:** remove the unified gate call from the three call sites
  (or flag-gate only the new general branch) **and restore
  `assertOwnerStatedSendGate` at `send()`** — the unified gate replaces it
  (§7), so removing the unified gate without restoring it would also
  remove the existing stated-total send protection. Proposals already sent
  keep their sent state; the gate is a pre-send check with no persisted
  state beyond the refusal activity events, so there is nothing else to
  unwind.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Review freshness (§5) | v1 counts any complete DES-10-F2 checklist, however old. Whether a price-sources review older than the D1 window still counts as "reviewed" for a stale price is a product decision. **Open founder decision.** |
| Review invalidation on edit (§5) | v1: a complete checklist counts even if lines/allowances changed after the review timestamps. A stricter rule (any line/allowance edit clears the attestation until re-reviewed) is a product decision. **Open founder decision.** |
| Stale catalog prices: pass labelled after review vs require a fresh re-price (§5) | v1 passes labelled when the checklist is complete and the amount is unchanged from the catalog. If Billy wants stale prices re-priced from a fresh source instead of labelled through, that is a stricter rule — decide before implementation. **Open founder decision.** |
| Labelling sequencing (§5) | v1 requires the label to render in the PDF + portal in the same implementation PR (fail-closed: refuse until it renders). If Billy wants the gate sooner with labelling as a follow-up, the gate lands refuse-only first. **Open founder decision (sequencing).** |
| Refuse-whole-send vs hold-lines (§4) | **Decided in this design: refuse the whole send** (§5.2 precedent + D2). A founder word overturns it at implementation review; the alternative (hold/strip lines) is recorded as rejected, not open. |
| `acceptOffline` gating (§2) | **Decided in this design: gated identically.** A staff-recorded acceptance of unchecked numbers is still an acceptance of unchecked numbers. Noted here because it changes an existing staff flow — if Billy wants in-person acceptances exempt, that is a founder word. |
| Estimate-level vs per-line review (§5) | **Decided in this design: estimate-level** (the DES-10-F2 checklist), consistent with finalize and with the stated-total gate. A per-line review attestation would be strictly stronger and is a follow-up if the founder wants it. |
| Catalog provenance gap (§3) | Most catalog lines may resolve to `unverified` ("no recorded source/date") until catalog provenance improves (AIE-006 registry). The gate will therefore require checklist review on most sends at first. That is correct fail-closed behavior, but Billy should see the measured split (§10 item 7) before production use. **Risk, not a decision — report the number.** |
| Line → catalog-row mapping (§3) | The mapping crosses two catalogs (DB rows + vendored JSON). This design specifies the resolution order and defaults; implementation must prove the mapping per line kind. If a line kind cannot be resolved, it fails closed (refuse), never open. |
| Review UI gap (§2) | `applyReviewedDraft` reviewers never see claim states (AIE-029 partial). The send gate is the backstop, but a reviewer can still accept a line whose price is stale without knowing it. Surfacing claim tags in the review UI is a follow-up (AIE-029), not this design. |
| Mixed estimates (`pricingBasis = mixed`) | The unified gate handles per-line basis (stated-total lines via the owner-stated branch, catalog lines via the general branch). No separate mixed-estimate handling is needed in v1. |
| Resend re-gating (§2) | **Decided in this design: resend re-runs the gate.** A resend after an estimate edit must not re-deliver ungated amounts. |
| Verified-snapshot storage (§2) | The snapshot must exist before the gate ships; its storage shape (new column/table vs existing record) is decided at implementation. **Implementation decision, recorded here.** |

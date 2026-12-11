---
status: draft
owner: platform
last_verified: 2026-12-01
source_of_truth: false
---

# AIE-003 / AIE-004 — Evidence Contracts & Truth Protocol (design spike)

Joint design for AIE-003 (Evidence contracts) and AIE-004 (Truth Protocol).
This is a **design spike only**: it defines the contract, the claim states, and
the enforcement shape, and the failing-test-first plan to implement them. It
changes no behavior, adds no migration, and introduces no new secret.

- Base verified against: main `930efe11` (2026-12-01)
- Depends on: AIE-002 (merged #1241), AIE-009 (partially implemented)
- Unlocks: AIE-005 (Claim-level verification), AIE-020 (Structured response
  contracts), AIE-029 (Evidence-aware UX)
- Queue record: `docs/athena/roadmap/aiq-intelligence.md` (AIE-003 / AIE-004 rows)

## 1. Problem

Athena can now put real facts in front of the model (AIE-002: assembled
context renders with provenance/freshness; #1236: Knowledge Engine reference
data surfaces when the org catalog is empty), but nothing in the system can
answer, per individual claim in a draft answer:

1. **Where did this number come from?** — `contextUsed` (#1204) is
   provider-section counts (`providerId`, `label`, `itemCount`), not
   per-claim sources.
2. **How old / how trusted is it?** — Knowledge Engine items carry no
   provenance, date, or source fields (`costbook.json`: 8 fields only —
   `category`, `equipmentCost`, `id`, `laborCost`, `materialCost`, `name`,
   `notes`, `unit`).
3. **May Athena assert it?** — the only truth rule today is a sentence in
   `GEMINI_SYSTEM_PROMPT` ("Never invent amounts, measurements, dates, or
   statuses") plus human review. A prompt instruction is not enforcement:
   nothing backend-side checks a draft against the evidence it was given.

The result is that a draft can state a price, a measurement, or a status
with the same confidence whether it came from the contractor's own verified
Costbook row, from an unverified legacy reference row, from a stale snapshot,
or from nowhere at all.

## 2. Verified current state (main `930efe11`)

Every claim below was checked against current code, not the Nov 30 audit
snapshot.

| Surface | What exists today | File |
| --- | --- | --- |
| Section provenance | `AthenaProviderSection` carries `status`, `freshness` (`live` / `fresh` / `stale` / `unavailable`, `fetchedAt`, `sourceVersion`, `sourceHash`), `source` (`providerId`, `providerVersion`), and an assembler-stamped `orgId`. Section-level only — no per-row/per-claim evidence. | `app/modules/athena-kernel/types.ts:132` |
| Tenant boundary | The renderer renders a section only when `status === "available"` AND the stamped `orgId` equals the requesting org. Foreign-tenant, unstamped, denied, degraded, and omitted sections render nothing (fail-closed). | `app/modules/athena-kernel/provider.ts` (`renderProviderSection`) |
| Rendered provenance | Each rendered section gets a header: `[Label context — providerId vX, freshness, fetched, source hash]`. Knowledge Engine items render a `provenanceStatus` tag; Costbook materials render name / unit cost / unit only — no source, no date. | `app/modules/athena-kernel/provider.ts` (`renderGeminiContextBlock`, `renderKnowledgeSection`, `renderCostbookSection`) |
| Provenance vocabulary | Three states exist and are shared: `documented` (traces to a recorded source, date, and review pass), `unverified-legacy` (no source/date/review trail; the safe default), `placeholder` (the source itself states the price is a stand-in). None may be read as "verified", "current", "local", or "nationally authoritative". | `app/modules/costbook/provenance.ts` |
| KE provenance resolution | The Knowledge Runtime resolves an item's `provenanceStatus` from its inferred **trade**, not from the record itself — the vendored JSON has no provenance field to read. | `app/modules/knowledge-runtime/repository.ts:238-255` |
| #1236 reference fallback | Reference rows carry `source: 'knowledge-reference'`, `orgId: null`, `provenanceStatus: 'unverified-legacy'`, synthetic `'knowledge:'` ids, and `referenceUnitCost`; they are read-only everywhere and org rows sort first, name-deduped. Name-dedup is render-only — dropped reference rows are retained as `competingEvidence` for claim construction (§3.1). | `app/modules/costbook/knowledgeReferenceSearch.ts`, commit `7f95e688` |
| AIE-002 context assembly | Classifier now emits estimate / costbook / memory intents; providers are query-driven; the assembler threads the query into cache keys; the renderer admits sections whole or skips them under the aggregate budget. | `app/modules/athena-router/classifier.ts`, `app/modules/athena-context-engine/assembler.ts`, `app/modules/athena-context-engine/providers/` |
| Attribution | `contextUsed` is provider-section counts only. | `app/modules/athena-kernel/types.ts:85`, `app/modules/athena-kernel/service.ts:439,685` |
| Validation | `assertValidContextProviderFetchResult` validates the **shape** of a provider fetch result (`data`, `itemCount`, `omittedFields`, `sourceVersion`, `sourceHash`) — it says nothing about the truth of the data. | `app/modules/athena-context-engine/resultValidation.ts` |
| Truth rule today | `GEMINI_SYSTEM_PROMPT` only: "Answer only from the user's message and the supplied context. Never invent amounts, measurements, dates, or statuses… When the question needs data that is not in the context, say what is missing instead of guessing." Zero hits for "Truth Protocol" in code and `docs/athena/`. | `app/modules/athena-kernel/provider.ts` |
| AIE-006 (#1225) | Code/permit questions are answered from reviewed Costbook references (`codeReferences.ts`) — the first reviewed-reference answering path. Its references are the natural first `verified`-capable source family for AIE-003 claims. | `app/modules/athena-router/codeReferences.ts` |

## 3. The evidence contract

### 3.1 One claim, one evidence set

A **claim** is a single assertable fact in a draft answer: an amount, a
measurement, a date, a status, or a named fact (e.g. "copper pipe is $2.10
per LF", "the estimate total is $2,351.78", "permit X is required in Vigo
County, IN"). Claims are **constructed by the backend from admitted
evidence**, never extracted from free model text after the fact (see §5):
the model may only repeat claim values the backend already holds.

```ts
// Additive types. Lives with the kernel types; no existing type changes.
type ClaimKind = "amount" | "measurement" | "date" | "status" | "fact";

type EvidenceKind =
  | "org-record"           // contractor's own org-scoped row (Costbook, estimate, customer, job)
  | "knowledge-reference"  // shared vendored KE data (#1236 fallback); orgId is always null
  | "reviewed-registry"    // AIE-006 reviewed Costbook references / source-authority registry
  | "org-memory"           // Athena memory preference/fact, confidence-gated by writePolicy
  | "user-supplied"        // fact the contractor stated in their own request message
  | "derived";             // deterministic computation over admitted evidence (AIE-018 formulas)

interface EvidenceSource {
  kind: EvidenceKind;
  providerId: string;          // e.g. "tradeos.athena.context.costbook"
  providerVersion: string;
  sourceId: string;            // stable record id; "knowledge:<uuid>" for reference rows
  sourceVersion?: string;      // KE snapshot hash / catalog version when known
  sourceHash?: string;         // content hash of the admitted section (already exists)
  fetchedAt: string;           // ISO; when the assembler admitted it
  ttlMs?: number;              // carried from the section's AthenaFreshnessEvidence
  expiresAt?: string;          // ISO; carried from the section's AthenaFreshnessEvidence —
                               // Gate 2 needs it for the response-time freshness re-check (§5.2, Slice 4)
  asOfDate?: string;           // ISO; when the underlying datum was recorded/observed, when known
  provenanceStatus: CostDataProvenanceStatus; // "documented" | "unverified-legacy" | "placeholder"
  orgId: string | null;        // requesting org, or null for shared reference data
}

interface AthenaClaim {
  id: string;                  // deterministic: hash(kind + subjectId + sourceId + field + value)
  kind: ClaimKind;
  subjectId: string;           // canonical subject identity — see below; conflicts compare
                               // only within one subject, never across different materials
  field: string;               // e.g. "unitCost", "totalPrice", "permitRequired"
  value: string;               // canonical rendering the model may repeat
  evidence: EvidenceSource[];  // one or more; see §4 for conflicts
  state: ClaimState;           // derived, see §4
  derivedAt: string;           // ISO; when the state was computed
  inputClaimIds?: string[];    // for a derived claim: the input claim ids it
                               // was computed from — Gate 2 re-derives the
                               // derived claim from these at response time (§4.3)
  supersededBy?: string;       // claim id, when a conflicting claim was resolved
}
```

Design rules:

- **Additive.** `AthenaClaim` attaches alongside `contextUsed`; no existing
  type, provider, or renderer signature changes. Providers keep returning
  their current data shapes; the assembler (or a small claim-builder over
  admitted sections) derives claims from section data + section provenance.
- **Deterministic ids.** `id = hash(kind + subjectId + sourceId + field + value)` makes
  the same fact from the same record the same claim across requests, so
  duplicates collapse (this matters for the AIE-009 scope-parse duplication
  — see §7) and the generation ledger can reference claims without storing
  raw text.
- **Canonical subject identity.** `subjectId` identifies *what the claim is
  about*, independent of where the evidence came from: the normalized
  subject name (the same normalization `mergeReferenceResults` uses for
  name-dedup), plus the unit for amount/measurement claims and the
  jurisdiction for permit/status claims — e.g.
  `hash(normalizedName + "|" + unit)` for a material price,
  `hash(normalizedName + "|" + jurisdiction)` for a permit rule. Two claims
  conflict only when `subjectId`, `kind`, and `field` all match and the
  values differ, so two different materials that happen to share a `kind` +
  `field` (e.g. two `amount` / `unitCost` prices in one admitted section)
  never conflict. The identity is computed the same way for org and
  reference sources, so a genuine disagreement about the same material
  (org row vs KE reference row) still matches and is detected.
- **User-supplied facts are evidence too.** A measurement, date, or fact
  the contractor states in their own request message ("the room is 12 ft
  wide") enters the claim set as an `EvidenceKind: "user-supplied"` claim
  (source: the request itself, `sourceId: "request:<message-id>"`), so
  Gate 2 (§5.2) never refuses a draft for repeating what the contractor
  said. A `user-supplied` claim caps at `unverified` (§4.3) — Athena
  repeats it labelled, never as a verified fact — and it never supplies a
  price or a status the contractor did not state.
- **One budget decision, made once.** The aggregate context budget is
  applied inside `renderGeminiContextBlock` today
  (`app/modules/athena-kernel/provider.ts`, the byte/char budget loop) —
  after assembly, and after `buildClaims` would run in the §3.2 pipeline.
  A section the renderer withholds must contribute zero claims, but a
  claim builder running before the renderer cannot see that decision. So
  the budget is computed once, before claim construction: the kernel
  applies the same budget rule to the assembled sections, producing the
  **budget-admitted set**, and passes that one set to both `buildClaims`
  and the renderer. A budget-withheld section never reaches either, so
  Gate 2 can never accept a value the model never received. Slice 2
  asserts a withheld section yields no claims in the attached claim set.
  Admission measures the **untagged** rendering (Slice 2, CodeRabbit
  review on #1254): the kernel builds claims from one admission pass and
  the provider renders from a second, and tags add bytes — measuring the
  tagged rendering would let the second pass withhold a section the first
  pass admitted (keeping claims the model never received) or admit a
  later section with no claims. The rendered block may exceed the
  measured budget by the tags' bytes (one short tag per priced row).
- **Competing evidence survives name-dedup.** `mergeReferenceResults`
  drops a reference row whose normalized name already exists among the org
  rows — that is correct for *rendering* (one row per material in the
  model input) but it would silently destroy the competing price the
  contract needs to see. The Costbook provider therefore hands
  `buildClaims` the pre-dedup rows as well: discarded reference rows ride
  on the section as read-only `competingEvidence` (never rendered to the
  model), and the claim builder admits claims from them alongside the
  winning row. When the org and reference prices for the same subject
  differ, the claim state is `conflicting` (§4) — visible, not silently
  resolved by sort order.
- **No new PII surface.** Claim values are the same facts already rendered
  into the model input; the contract adds provenance metadata, not new data.
  Record ids (`*Id`), org/user ids, permission names, and request ids are
  never rendered to the model — the existing renderer allowlist stands.
- **Vendored data stays dateless.** KE `costbook.json` gains no
  provenance/date/source fields in this design (that is an AIE-006 /
  AIE-015 ingestion decision). Until ingestion exists, every KE-sourced
  claim carries `asOfDate: undefined` and `provenanceStatus:
  "unverified-legacy"`, which caps its state at `unverified` (§4). The
  contract must never let a missing field silently read as documented.

### 3.2 Where claims are built

Claims are built in the kernel, **after** `assembleAthenaContext` returns
and **before** `generateDraft` is called, from the budget-admitted sections
only (§3.1 — one budget decision, made once). `buildClaims` also receives
the request's user-supplied facts (§3.1) and the sections' pre-dedup
`competingEvidence` (§3.1) — both are inputs to claim construction, not
rendered context:

```
assembleAthenaContext → admitted sections (orgId-stamped, fail-closed)
  → applyBudget(sections)                 // NEW: the one budget decision;
                                          // the same set goes to both calls below
  → buildClaims(budgetAdmitted, orgId, userFacts, competingEvidence)
                                          // NEW, pure + deterministic
  → renderGeminiContextBlock(budgetAdmitted) // AIE-002, unchanged except it
                                      // renders the pre-budgeted set; claims ride as
                                      // per-row evidence tags, §3.3
  → generateDraft                     // model sees claims + their state tags
  → verifyDraftClaims(draft, claims)  // AIE-004/AIE-005 gate, §5
```

`buildClaims` is pure: same admitted sections in, same claims out. It runs
over the section renderers' allowlisted fields (the same fields the renderer
already picks out), so a claim can only repeat a fact the model was already
allowed to see. Tenant rule, unchanged from AIE-002: a section contributes
claims only when its stamped `orgId` equals the requesting org, **or** it is
shared reference data (`orgId: null` + `kind: "knowledge-reference"`).

### 3.3 What the model sees

The renderer gains one additive behavior: each rendered row carries its
claim-state tag, e.g.

```
- 3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF [claim: unverified — reference data, no recorded source/date]
```

The tag is the state (§4) plus a one-phrase reason. The system prompt gains
one additive sentence (no other prompt change in this design): *"Repeat a
tagged number, date, or status only as shown with its claim tag; never upgrade an
'unverified' or 'stale' claim to a certain statement."* The rule is scoped
to tagged values — estimate totals and other untagged figures render
without a claim tag and stay repeatable as supplied context (narrowed from
"a number, date, or status" during Slice 2 review on #1254, because the
unscoped wording could make the model omit valid untagged figures). The prompt stays a
backstop; enforcement is backend-side (§5), never prompt-only.

## 4. Claim states

Five states. States are **derived at claim-assembly time** from the evidence
set, not asserted by the model and not stored as free text on the draft.

| State | Meaning | Entry condition |
| --- | --- | --- |
| `verified` | The claim traces to admitted evidence that is documented, fresh, and uncontested. Athena may assert it plainly. | All evidence `provenanceStatus === "documented"`, freshness within policy (§4.2), no conflicting evidence admitted, and the source kind is `org-record` or `reviewed-registry` (or `derived` over verified inputs). |
| `unverified` | Evidence exists but its provenance cannot establish it, or no evidence is attached yet. Athena may show it only labelled as unverified. | Any evidence has `provenanceStatus` `unverified-legacy` or `placeholder`, or `asOfDate` is unknown for a dated claim, or the claim has no evidence attached. This is the **default and the safe state** — anything unrecognized resolves here, never to `verified`. |
| `stale` | The claim was verifiable, but its evidence has aged past policy or been superseded by a newer source version. | `fetchedAt` + TTL expired, or `sourceVersion`/`sourceHash` no longer matches the current source, or `asOfDate` is older than the per-kind freshness threshold (§4.2). A stale claim keeps its evidence attached so the contractor can see what changed. |
| `conflicting` | Two admitted evidence records disagree on the same claim (same `subjectId` + `kind` + `field`, different `value`). | E.g. org Costbook price vs KE reference price for the same material; two reviewed references disagreeing on a permit rule. Both evidence sets stay attached; neither value is asserted. |
| `unknown` | No evidence could be admitted for the question. | Provider denied / omitted / degraded, query returned no rows, or the question needs data outside every admitted section. An `unknown` claim is not a claim at all — it is the instruction to say what is missing (the existing system-prompt behavior, now backend-enforced). |

### 4.1 Transitions

States are re-derived on every request from current evidence — they are not
a stored lifecycle with manual transitions. The transition table is the
derivation order, evaluated top to bottom; the first matching rule wins:

```
1. no evidence admitted                    → unknown
2. conflicting evidence admitted for the same subject
   (same subjectId + kind + field, different value) → conflicting
3. any evidence provenance ≠ documented
   or asOfDate unknown (dated claim)       → unverified
4. evidence aged past policy / superseded  → stale
5. all evidence documented + fresh + uncontested → verified
```

Promotion and resolution happen outside the chat path, by review — never by
the model:

**Expiry and provenance, when both hold:** provenance wins the state. A
claim whose evidence is undocumented stays `unverified` even after its
evidence expires, because it was never verifiable — `stale` means "was
verifiable, aged past policy", and an undocumented claim cannot claim
that history. The expiry is not hidden: the claim's reason carries both
conditions ("unverified — no recorded source/date; evidence expired
<date>"). The response-time re-check (§5.2) applies the same rule: a claim
that was `verified` at assembly and whose evidence expired by response
time re-derives as `stale`; a claim that was `unverified` stays
`unverified` with the expiry appended to its reason. This is what §4.2's
"expired evidence becomes `stale` at verification time" means — it is
scoped to claims that were `verified` at assembly.

- `unverified → verified`: a review pass records source + date and promotes
  the underlying record to `documented` (the AIE-006 / AIE-015 review flow,
  or a contractor confirming their own org row). The claim re-derives as
  `verified` on the next request. The model never promotes.
- `conflicting → verified`: review picks the winning source; the losing
  claim is marked `supersededBy` the winner and is no longer assertable.
  Until review resolves it, both values stay visible and neither is asserted.
- `verified → stale`: time, TTL expiry, or a source-version change. No
  review needed — re-derivation handles it. Re-validation re-promotes.
- `verified → unverified`: the source's provenance is downgraded (e.g. a
  `documented` record is found to rest on a bad source). Fail-closed: doubt
  demotes, never the reverse.
- `stale → verified`: the source is revalidated (fresh fetch, same value,
  new `asOfDate`) — re-derivation, not a manual state edit.

### 4.2 Freshness policy (per-kind thresholds)

Freshness reuses the existing `AthenaFreshnessEvidence` (`fetchedAt`,
`ttlMs`, `expiresAt`, `sourceVersion`, `sourceHash`). `EvidenceSource`
carries the section's `ttlMs` and `expiresAt` through (§3.1) so the
response-time freshness re-check in Gate 2 / Slice 4 has the inputs it
needs: a claim that was `verified` at assembly and whose evidence expires
between assembly and response is downgraded to `stale` at verification
time, even though it was fresh when assembled; an `unverified` claim stays
`unverified` with the expiry surfaced in its reason (§4.1). The per-kind staleness thresholds — how old a price, a permit rule, or a job status may be before
its claim goes `stale` — are set by founder decision D1 (see §8, decided
2026-12-02): 90 days for supplier-influenced materials, 12 months for
labor rates. The contract applies those thresholds on top of the
mechanical rules: section TTL expiry and source-version/hash mismatch. A claim with no
`asOfDate` can never be `verified` for a dated kind (`amount` prices
included), which keeps the dateless KE corpus honestly `unverified`.

### 4.3 Cap rules (fail-closed)

- A `user-supplied` claim can never be `verified` — it caps at
  `unverified` with the reason "stated by the contractor, not independently
  verified". It is still assertable labelled (Gate 2 must not refuse a
  draft that repeats it), and it never upgrades another claim's state.
- A `knowledge-reference` claim can never be `verified` — its
  `provenanceStatus` is `unverified-legacy` by construction (#1236) and its
  `orgId` is null. It caps at `unverified`.
- A `placeholder` claim can never be `verified` or `stale` — it is
  `unverified` with the reason "source states this is a stand-in".
- A `derived` claim (AIE-018 computation) is only as strong as its weakest
  input, under the weakness order `verified` > `unverified` > `stale` >
  `unknown` > `conflicting` (strongest first): one `unverified` input
  makes the derived claim `unverified`; a `stale` input makes it `stale`;
  an `unknown` input (no evidence admitted for it) makes it `unknown` —
  the total cannot be computed from a missing input, so the derived claim
  is the instruction to say what is missing; a `conflicting` input makes
  it `conflicting`. A derived claim is `verified` only when every input
  claim is `verified`. The derived claim records its inputs in
  `inputClaimIds` (§3.1) so Gate 2 can re-derive it at response time from
  the re-checked input states instead of trusting the assembly-time state.
- A denied / omitted / degraded section contributes zero claims. Absence of
  evidence is `unknown`, never a silent omission.

## 5. AIE-004 Truth Protocol — enforcement shape

The Truth Protocol is the backend gate that makes §3–§4 real. It is three
deterministic checks in the kernel, all after `generateDraft` returns and
before the draft reaches the contractor. No model call, no model judge, no
new provider.

### 5.1 Gate 1 — claim attachment (construction-time)

`buildClaims` (§3.2) attaches the claim set to the kernel result
(alongside `contextUsed`). The workspace renders claim states from this
backend-supplied set (AIE-029 UX consumes it later); the model never
supplies claim states.

### 5.2 Gate 2 — output verification (response-time)

`verifyDraftClaims(draftText, claims)` — deterministic, no LLM:

1. Scan the draft for assertable values — amounts `$x.xx`, measurements
   with units, and status phrases — drawn from the admitted claim values.
   (Dates and named facts are NOT scanned in Slice 3; see "Supported
   assertion forms" below — they are AIE-005's scope.) Matching binds
   **subject + field + value**: a
   draft assertion matches a claim only when the claim's `value` appears
   together with its subject's rendered name (same sentence or line) and
   the `field` matches — the claim's value form carries its field (a
   per-unit price value is a `unitCost` assertion; a total value is a
   `totalPrice` assertion), so subject + cents is the exact-match binding
   in Slice 3 — a bare value admitted for one subject never
   validates an assertion about another (an admitted copper price of
   `$2.10` does not validate a draft saying PVC costs `$2.10`). Status
   assertions are detected the same way: a draft status phrase (lifecycle/status terms drawn from the admitted `status`
   claims, plus the closed vocabulary of canonical lifecycle statuses)
   with no matching `status` claim for that subject + field is an invented value. Before checking
   freshness, re-derive each matched claim's state from its evidence's
   `ttlMs` / `expiresAt`, applying the §4.1 expiry rule (a claim that
   was `verified` at assembly and expired by response time re-derives as
   `stale`; an `unverified` claim stays `unverified` with the expiry in
   its reason); a `derived` claim is re-derived from its `inputClaimIds`'
   re-checked states under the §4.3 weakness order.
2. Every asserted value must match an admitted claim with state `verified`
   or `unverified` — including `user-supplied` claims, so a draft that
   repeats a measurement or date the contractor stated in their message
   is not refused as invented. A value with **no matching claim** is an invented value.
3. On a violation, fail closed per severity:
   - **Invented amount / measurement / status** (a
     value with no claim): the draft is **refused** — the kernel returns
     the existing "say what is missing" response naming the unsupported
     assertion, and the generation ledger records a
     `truth_protocol_refusal` with the claim ids checked. (Refusal, not
     silent redaction: a contractor must not receive a draft that quietly
     dropped the number they asked for.)
     **Amendment (DES-4 leg-2 follow-up, 2026-12-11):** in contractor
     chat, an invented assertion degrades instead of refusing the whole
     draft when admitted content remains — its sentence is withheld and
     the value is named in a "withheld as unverified" note (the AIE-011
     document-assertion precedent), so nothing is silently dropped and
     the grounded remainder is delivered. Refusal stands when nothing
     admitted survives withholding, in `customer-estimate` (D2), and
     for conflicting/unknown assertions. The same change admits the
     tenant's own scoped records as verified-by-record claims (estimate
     total/cost, job scheduled start) — before it, Athena summarizing
     the selected job back to its owner was refused as invented.
     Withholding covers every sentence an invented fact phrase spans,
     and a matched assertion in a withheld sentence stays in the audit
     ledger marked `delivered: false`, excluded from the
     delivered-evidence counts. The sole-subject fallback for a
     subjectless continuation ("The total is …", "It starts …")
     preserves the continuation's field signal, so a cost figure
     never verifies as the total and a start date never as the end.
   - **Unverified claim asserted as certain** (draft states an `unverified`
     value without its qualifier): the draft is **downgraded** — the kernel
     appends the claim's qualifier and a warning (`AthenaWarning`,
     `truth_protocol_unverified_claim`), and the ledger records it.
   - **`stale` value asserted**: same downgrade path, with the stale
     reason surfaced, so the contractor sees why the number is hedged.
   - **`conflicting` value asserted**: the draft is **refused** — the
     kernel returns the "say what is missing" response presenting the
     disagreement (both values with their sources) without selecting a
     winner, and the ledger records a
     `truth_protocol_conflict_refusal`. A conflicting value is never
     delivered with a warning appended: neither disputed value is
     assertable (§4).
4. Values that match a `verified` claim pass through untouched.

**Decision table (implemented in Slice 3, `TRUTH_PROTOCOL_DECISION_TABLE`).**
The action depends on the claim state and on the destination. The kernel
draft path is `contractor-chat`; `customer-estimate` is enforced by the
verifier for the future estimate/proposal send path (D2: an `unverified`
amount must never appear in a customer-sendable draft without review —
Slice 3 is where that constraint gets enforced, and the verifier is the
enforcement point; wiring the customer destination into the
estimate/proposal send path is a disclosed follow-up, since the kernel has
no customer-draft call site today and `applyReviewedDraft` is
human-reviewed):

| claim state | contractor-chat | customer-estimate |
|---|---|---|
| verified | pass | pass |
| unverified | downgrade | refuse |
| stale | downgrade | refuse |
| conflicting | refuse | refuse |
| unknown | refuse | refuse |

A `derived` claim (e.g. an estimate total) follows its re-derived state:
in the customer path it passes only when every input claim is `verified`
(the derived-total rule). A subject-less money token next to a total word
(`total`, `subtotal`, `tax`, `balance due`, `amount due`, `grand total`)
passes in contractor-chat, and in the customer path only when at least one
amount matched and all matched amounts are verified.

**Supported assertion forms (implemented).** Amounts (`$` money tokens,
bound to the nearest admitted subject name on the line — nearest preceding,
else nearest following; subject + cents must match a claim), measurements
(only when measurement claims are admitted; a user-supplied measurement
repeated plainly passes with no qualifier), and statuses (only when status
claims are admitted; closed vocabulary of lifecycle terms on lines naming a
status subject). **Dates (AIE-005 follow-up):** ISO (`2026-12-15`), US
slash (`12/15/2026`), and long-form (`December 15, 2026`,
`15 December 2026`) tokens, normalized to the ISO day; a token binds to
the nearest admitted date subject in its sentence and must match that
subject + ISO date + the field its wording signals (`starts` →
`scheduledStart`, `ends` → `scheduledEnd`, `due`/`deadline` → `dueDate`,
`issued` → `issuedDate`; no signal matches any field). A bare-ISO date
claim (a date the contractor stated) matches by value alone, no subject
needed. A month-year ("December 2026") or a month without a year
("Dec 15") is not a recognized date token — unscanned, documented. There
is no "as of" carve-out: a reference date with no claim is refused
fail-closed, and the AIE-031 benchmark measures whether that needs
narrowing. **Named facts (AIE-005 follow-up):** the phrases are drawn
from the admitted `fact` claims themselves — there is no closed vocabulary
for arbitrary facts, so with no fact claim admitted the kind is unscanned
(the Slice 3 measurement/status precedent). A phrase on a line must appear
together with its subject's rendered name: a phrase with no subject, or
with a different admitted subject, is invented. The fact phrase is the
natural form the draft repeats ("a permit is required for roofing", not
the telegraphic "permit required for roofing") — Gate 2 is
exact-match-first, so the phrase must be the wording the model repeats
verbatim. No section builds `fact` claims yet: no admitted section carries
a canonical named fact in a renderer-allowlisted field — the AIE-006
reviewed registry is the design-named first source, and the verifier scans
`fact` claims source-agnostically until it exists. Amount
matching is exact-match-first on cents; the unit must match when the claim
carries one, and equivalent units match through the claim builder's unit
synonyms (e.g. `SF` / `sq ft`). Source-version/hash mismatch cannot be
detected from the assembly snapshot — out of scope, documented.

Gate 2 is deliberately exact-match-first: the false-positive cost of a
fuzzy matcher (flagging a legitimately reworded answer) is worse than the
false-negative cost of a reworded invented number in the first slice.
Fuzzy/structural matching is an AIE-005 follow-up, gated on measured
precision from the AIE-031 benchmark.

### 5.3 Gate 3 — audit (ledger)

The generation ledger records, on the generation record's `provenanceJson`
under `truthProtocol`: the Gate 2 verdict (`passed` / `downgraded` /
`refused`), the admitted claim ids, one entry per asserted value (claim id,
state, field, value, evidence source ids), the refused assertions (value +
reason), the downgraded values, the refusal code where applicable
(`truth_protocol_refusal`, `truth_protocol_conflict_refusal`), and the
`checkedAt` timestamp. No raw prompts or raw draft text are stored (existing
telemetry rule) — the ledger carries ids, states, and values only, which is
enough to reconstruct what was checked and why without the draft itself.
The verdict is also stamped on the model span's metadata
(`truthProtocolVerdict`, `truthProtocolCheckedClaims`). This gives the
AIE-005 verification work and the AIE-035 telemetry a per-claim audit trail
without new storage: claim ids are hashes, evidence source ids are the
existing record ids.

### 5.4 What the protocol does NOT do

- It does not judge whether a `verified` claim is *right* — verification of
  the underlying record is the review pipeline's job (AIE-006/AIE-015).
- It does not call the model to check the model (no model-judge in this
  slice; AIE-005 may add one as supplemental only, never as the gate).
- It does not change the spend cap, the provider, the model, or the
  single-call shape. It adds one pure builder + one deterministic checker
  in the kernel path.

## 6. Composition

### 6.1 With AIE-002 (assembled context)

The contract is additive on top of the AIE-002 assembly:

- The assembler's fail-closed tenant boundary is unchanged and is the
  contract's tenant boundary too: claims inherit the section's stamped
  `orgId`; a claim from an unstamped or foreign section cannot exist.
- The renderer's section-header provenance (`providerId`, version,
  freshness, source hash) becomes the section-level half of the evidence;
  the contract adds the per-row half (claim tags, §3.3).
- The aggregate context budget is unchanged in size: claim tags are short
  (`[claim: unverified — …]`), sections are still admitted whole or
  skipped, and a section withheld by budget contributes zero claims. The
  budget decision itself is now made once, before claim construction, and
  the same admitted set goes to both `buildClaims` and the renderer (§3.1).
- The cache key already includes the query (AIE-002), so claims derived
  from cached sections are query-scoped by construction.

### 6.2 With the #1236 reference fallback

The fallback already produces exactly the fields the contract needs
(`source: 'knowledge-reference'`, `orgId: null`, `provenanceStatus:
'unverified-legacy'`, synthetic `'knowledge:'` ids, `referenceUnitCost`).
Composition is a mapping, not a new fetch:

- Reference rows map to `EvidenceKind: "knowledge-reference"`, `orgId:
  null`, `sourceId: "knowledge:<uuid>"`, `provenanceStatus:
  "unverified-legacy"`, `asOfDate: undefined` → claims cap at `unverified`.
- Org rows map to `EvidenceKind: "org-record"` with the org's `orgId`; they
  reach `verified` only when their provenance is `documented` and fresh.
- Org rows sort first and name-dedupe for *rendering* (existing #1236
  behavior) — but the dedup is render-only. The reference rows dropped by
  `mergeReferenceResults` are retained on the section as read-only
  `competingEvidence` (§3.1) and reach `buildClaims`, so when an
  org row and a reference row name the same material with different prices,
  both claims are admitted and the claim state is `conflicting` until review
  resolves it. This is the intended behavior: the conflict must be visible,
  not silently resolved by sort order.
- Reference rows stay read-only; the contract adds no import path and no
  write path.

### 6.3 With AIE-006 (#1225, reviewed references)

Reviewed Costbook references are the first source family that can honestly
produce `verified` claims: their registry entries carry a recorded source,
date, and review pass. The contract treats `reviewed-registry` as
`verified`-capable on the same terms as a `documented` org record. Until
the Source Authority Registry (AIE-006 full scope) exists, only the #1225
code-reference path qualifies.

## 7. AIE-009 dependency — the gap this design must survive

AIE-009 (Query-driven Knowledge Runtime) is only partially implemented, and
the contract is designed to compose with the gap rather than stall on it:

- **Landed:** #1220 fixed substring matching in `searchKnowledgeRecords`
  only; the #1236 grounding fallback; the AIE-002 query-driven providers.
- **Still open (verified 2026-12-01):** no stopword list in
  `knowledge-runtime` (common words score ~14 pts each in matching); the
  matcher family (`matcher.ts` rerank, `scoreNameMatch`) is still
  substring-based; scope-parse logic is duplicated in
  `structuredEstimator.ts` vs `scopeItems.ts`. (Note: the *Costbook
  context provider* has its own stopword list,
  `CATALOG_SEARCH_STOPWORDS` in `costbookProvider.ts` — the gap is
  knowledge-runtime specifically.)
- **Effect on this design:** none on correctness. Retrieval precision
  affects *which* records get admitted (recall), not whether admitted
  records carry evidence: every admitted record gets its evidence attached
  at claim-build time regardless of how it was ranked. A poorly ranked
  result still yields an honestly-labelled `unverified` claim; a missing
  result yields `unknown`. The contract degrades gracefully as retrieval
  improves.
- **One contract requirement from the gap:** claim ids are deterministic
  hashes (§3.1) so the duplicated scope-parse paths cannot create two
  different claims for the same fact — duplicates collapse to one claim id.
  The AIE-009 scope-parse dedup should still land, but the contract does
  not depend on it.

## 8. Decisions (founder-only — D1/D2 decided 2026-12-02)

These are product decisions only Billy can settle. They are recorded here,
not invented. Forge's recommendation is stated for each; the implementation
lanes must not pick them unilaterally. D1 and D2 were **decided by Billy
2026-12-02** (his tap on the options presented that morning); Slice 2
implements them verbatim.

- **D1 — Price-staleness threshold.** How old must a price be before its
  claim goes `stale` (e.g. 90 days? 12 months? per trade?) — and does a
  `documented` price with no `asOfDate` stay `verified` or drop to
  `unverified`? *Forge's recommendation:* 90 days for supplier-influenced
  materials, 12 months for labor rates, and any dated claim with no
  `asOfDate` caps at `unverified` — a date you cannot show is a date you
  cannot trust. **Decided 2026-12-02: 90 days for supplier-influenced
  materials, 12 months for labor rates; any dated claim with no
  `asOfDate` caps at `unverified`.**
- **D2 — May `unverified` claims be shown at all?** Option (a): show them
  labelled "unverified — reference data, confirm before quoting" (keeps
  Athena useful on fresh orgs with empty catalogs). Option (b): withhold
  `unverified` amounts from drafts entirely and answer "what is missing"
  until the org's own catalog is seeded. *Forge's recommendation:* (a) —
  the #1236 fallback exists precisely because empty catalogs made Athena
  useless, and a labelled number the contractor can check beats silence;
  but `unverified` amounts must never appear in an estimate draft that
  could be sent to a customer without review. **Decided 2026-12-02:
  option (a) — show them labelled "unverified — reference data, confirm
  before quoting"; `unverified` amounts must never appear in an estimate
  draft that could be sent to a customer without review.**

## 9. Failing-test-first implementation plan

Order matters: contract types first, then claim construction, then the
Truth Protocol gate, then claim-level verification (AIE-005). Each slice
lands as its own PR through the hourly queue; no slice changes model,
provider, or spend behavior.

### Slice 1 — AIE-003: contract types + claim builder (pure)

1. Failing tests first, in `app/tests/athena-evidence-contracts.test.ts`
   (new): construct admitted sections (an org Costbook material with
   `documented` provenance, a KE reference row with `unverified-legacy`,
   a denied section, a foreign-tenant section) and assert
   `buildClaims` returns: a `verified`-capable claim for the documented
   org row, an `unverified` claim capped for the reference row, zero
   claims from the denied/foreign sections, and identical claim ids for
   the same fact built twice. Plus the four Codex-review scenarios: two
   different materials sharing `kind` + `field` produce two claims and
   no conflict (subject identity separates them); the same material as
   an org row and a pre-dedup competing reference row with different
   prices produces a `conflicting` claim; a measurement the contractor
   stated in their message produces a `user-supplied` claim capped at
   `unverified` that Gate 2 accepts; and an `EvidenceSource` carries the
   section's `ttlMs` / `expiresAt`. Run it: it fails (no `buildClaims` exists).
2. Implement: `EvidenceSource` / `AthenaClaim` / `ClaimState` types in
   `app/modules/athena-kernel/types.ts` (additive); `buildClaims` as a
   pure function in a new `app/modules/athena-kernel/claims.ts`, over the
   renderer allowlist fields only; wire it into the kernel after assembly,
   before `generateDraft`; attach the claim set to the kernel result
   alongside `contextUsed`.
3. Validate: the new suite, full kernel + context-engine suites, the
   existing cross-tenant regression test, `athena:contracts`. No behavior
   change: claims are computed and attached, not yet rendered or enforced.

### Slice 2 — AIE-003: renderer claim tags

1. Failing tests first, extend
   `app/tests/athena-kernel.gemini-provider.test.ts`: an admitted KE
   reference row renders with an `[claim: unverified …]` tag; an org row
   with `documented` provenance renders with `[claim: verified]`; a
   section withheld by budget yields no claims in the claim set attached
   to the result (the one-budget-decision rule, §3.1) and renders no
   claim tag. Run it: it fails.
2. Implement: per-row claim tags in the section renderers
   (`provider.ts`), one additive system-prompt sentence (§3.3).
3. Validate: provider suite, benchmark re-run
   (`athena-contractor-benchmark`), staging chat call showing the tag on
   a reference price.

### Slice 3 — AIE-004: Truth Protocol gates

1. Failing tests first, in `app/tests/athena-truth-protocol.test.ts`
   (new): a draft asserting a price with no matching claim is refused
   (`truth_protocol_refusal`); a draft asserting an `unverified` value as
   certain is downgraded with a warning and the qualifier appended; a
   draft asserting only `verified` values passes untouched; a draft
   asserting a `conflicting` value is refused with both values presented
   and no winner selected (`truth_protocol_conflict_refusal`); a draft
   saying PVC costs `$2.10` when only a copper price of `$2.10` was
   admitted is refused (subject + field binding, §5.2); a draft saying a
   job is `complete` when only `in progress` was admitted is refused;
   a derived total whose input went `stale` between assembly and response
   re-derives as `stale` via its `inputClaimIds`. Run it: it fails (no `verifyDraftClaims` exists).
2. Implement: `verifyDraftClaims` (exact-match, deterministic) in a new
   `app/modules/athena-kernel/truthProtocol.ts`; wire it into the kernel
   after `generateDraft`, before the result returns; ledger entries for
   verdict + claim ids (no raw text).
3. Validate: the new suite, full kernel suite, benchmark re-run. Staging
   evidence: a staging chat question answered with an invented number
   (prompt-injection fixture) is refused, not delivered.

### Slice 4 — AIE-005: claim-level verification

1. Failing tests first: extend the Slice 3 suite with the deterministic
   checks the audit named — per-claim source coverage (every asserted
   value has ≥1 evidence source), freshness re-check at response time
   (a claim whose evidence `expiresAt` falls between assembly and
   response is downgraded — the expiry fields carried on
   `EvidenceSource`, §3.1, are what make this check possible), and a `contextUsed` upgrade: `contextUsed` entries gain
   per-claim source counts (provider-section counts stay for
   compatibility; the new field is `claims: { claimId, state }[]` per
   entry). Run them: they fail.
2. Implement: the response-time re-check in `verifyDraftClaims`, and the
   `contextUsed` claim attachment in the kernel result. Model-judge, if
   ever added, is supplemental scoring only — it never replaces the
   deterministic gate.
3. Validate: full Athena suites, benchmark re-run, `athena:eval` baseline
   once AIE-031 lands it. Staging evidence: a staging chat answer's
   `contextUsed` lists the claim ids and states behind each asserted
   number.

### Explicitly out of scope for these slices

Model or provider change; new tools; external research (AIE-012/013);
KE ingestion or provenance backfill (AIE-006/AIE-015); the AIE-009
stopword/matcher fixes (parallel work, composes but does not block);
conversation persistence (AIE-021); any migration or schema change —
claim state is derived per request, not stored.

## 10. Tenant isolation & security notes

- Claims inherit the AIE-002 section boundary: only sections stamped with
  the requesting `orgId`, plus shared reference data (`orgId: null`,
  `kind: "knowledge-reference"`), can produce claims. No new data crosses
  tenants; the contract adds metadata to facts already admitted.
- Claim ids are hashes of kind + source id + field + value — they reveal
  nothing about another tenant, and a foreign section contributes zero
  claims by construction (Slice 1 tests assert this).
- The Truth Protocol gate runs inside the kernel's existing request scope
  (JWT → membership → forced RLS); it adds no new query path and no new
  external call.
- The ledger records claim ids, states, and source ids — never raw prompts,
  raw drafts, ids of other tenants, or secrets.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:846c1560702b8d2044e441e82155a699f0c00da61a2bf7d8304b37ad7159e7f1 -->

## Post-merge implementation risks (#1243)

The merge delivered a design only. It added no runtime gate, migration, or
public API change. Use these checks when reviewing the implementation slices.

- **Slice 1 — Evidence and tenant boundaries (§3, §10).** Require the
  requesting org’s stamp on the enclosing section. Treat a null org on a
  row as shared only when the row comes from the trusted Knowledge Engine
  reference path. Test foreign, unstamped, denied, and budget-withheld
  sections, including their competing rows. A competing row hidden by
  deduplication can establish a conflict but must not authorize a model
  assertion. Move the budget exclusion test into Slice 1 if it attaches
  claims; in Slice 2, verify the final rendered size includes claim tags.
- **Slice 1 — Conflict identity and retrieval (§3.1, §6.2).** The
  Costbook context provider currently queries org materials; the existing
  reference merge drops same-name rows and can stop at its result limit.
  Test the real provider-to-builder path with a full org result page and
  a competing reference price. Also test same-name materials with
  different specifications and equivalent units; a display name alone
  does not establish that two prices are comparable. Keep the dateless
  reference price from becoming verified pending AIE-006/AIE-015.
- **Slice 2 and Gate 2 release — Product policy (§4, §5.2, §8).**
  D1 and D2 are decided (2026-12-02; see §8) and Slice 2 implements them.
  Before shipping draft behavior that depends on those decisions, agree
  on a state-by-destination decision table and test contractor drafts and
  customer-facing estimates separately; verify that copying a draft into
  an estimate cannot drop the required qualification or review. Gate 2
  currently permits labelled unverified values and describes
  warning-only handling for stale values, even though its allowlist
  excludes stale values.
- **Slice 3 — Assertion coverage (§5.2).** Define the supported assertion
  forms and how Gate 2 handles ambiguous or unsupported forms. A subject
  and value appearing on the same line do not establish which field the
  value describes. Test lines with multiple subjects or fields, an
  unsupported named fact, and an unfamiliar value. Measure missed
  assertions as well as incorrect refusals before describing the gate as
  covering free-form drafts.
- **Slices 3–4 — Freshness at delivery (§4.2–§4.3, §5.2, §9).**
  Slice 3 already expects a derived total to reflect an expired input,
  but Slice 4 lists the response-time recheck as new work. Assign the
  recheck before Gate 2 ships with that guarantee. Use a controlled clock
  to test expiration during generation for verified, unverified, and
  derived claims; specify how a change in source version is detected if
  the request only carries the assembly-time snapshot.
- **Slices 1, 3, and 4 — API and audit scope (§5.1, §5.3, §9).**
  Separate internal evidence from the fields serialized to clients.
  Keep existing context provider counts and test the response with and
  without optional claim summaries. For the generation ledger, verify
  that the existing tenant-scoped provenance record can capture the final
  verdict and approved identifiers without a migration. Test that raw
  requests, drafts, and internal identifiers outside the approved ledger
  fields stay out of client responses and stored audit data.

## 11. Acceptance criteria for the design

<!-- /coderabbit-ai-generated:v1 -->

- [ ] AIE-003/AIE-004 rows in `aiq-intelligence.md` can move from "Pending"
  to "Design approved" on this doc, with no code claim made.
- [ ] Slice 1–4 plans are executable by a lane without re-deriving the
  contract (types, states, transitions, gate behavior, and test files are
  all named here).
- [x] D1/D2 are answered by Billy (decided 2026-12-02) before Slice 2 renders claim tags to
  contractors (Slice 1 can land without them — it only computes and
  attaches).
- [ ] No slice in §9 changes model, provider, spend cap, or any user-visible
  behavior before its own PR, tests, and queue review.

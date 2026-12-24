---
status: draft
owner: platform
last_verified: 2026-12-24
source_of_truth: false
---

# Athena material intake — live photo/note extraction design

Successor to the #1513 fixture-backed prototype. Billy: "Continue wiring"
(2026-12-21); production enablement authorized after staging proof.
#1513 merged 2026-12-22 (`642a1a9f`); this branch rebases the Dec 21
live-extraction build (`a5d7d8e2`, never pushed) onto current main,
preserving #1513's spec-conflict guard and epsilon waste rounding and
adding fresh-wins + unit-mismatch pricing. Live Gemini vision extraction
behind a dark-by-default flag, fixture fallback, Costbook-only pricing,
D2 labels, deterministic eval set. **No route, UI, or estimate write is
wired yet** — nothing on main or this branch calls the extractor, so
flipping the staging flag alone changes no behavior. The route/UI slice
(§8.4) must land before any signed-in staging proof is possible.

## 1. What exists today

- #1513 (another lane, not modified here): fixture extractors →
  `buildDraftMaterialList` → review-only draft priced from Costbook
  supplier observations, 90-day stale labels, unmatched unpriced.
- Main already has the Gemini provider path this reuses: provider config
  (`ATHENA_PROVIDER_MODE`, `GEMINI_API_KEY`, `ATHENA_GEMINI_MODEL`) in
  `app/modules/athena-kernel/configuration.ts`, the generateContent call
  shape + token rates in `app/modules/athena-kernel/provider.ts`
  (including `inline_data` image/jpeg photo parts), client photo prep in
  `web/src/lib/athena-photo.ts` (metadata stripped, ≤1280px, ≤700k base64
  chars), and the $1/org/day spend cap in
  `app/modules/athena-kernel/spendCap.ts`.
- This branch builds on main in the same module path as #1513, as a
  superset. Whichever lands second rebases onto the other and keeps the
  superset; the prototype's types/service/fixtures/tests are preserved
  and extended, not forked.

## 2. Flow

```text
photo (athena-photo.ts JPEG) ─┐
                              ├─► resolveMaterialIntakeExtractor()
note photo / note text ───────┘     flag? provider? key? spend cap?
                                        │ live              │ otherwise
                                        ▼                   ▼
                              Gemini vision extraction   labelled fixture
                              (structured JSON,          (provenance
                               no price fields)           "fixture" +
                                        │                   fallbackReason)
                                        ▼                   │
                              parseExtractionJson() ◄───────┘
                              validate / clamp / merge /
                              drop model-supplied prices
                                        │
                                        ▼
                              buildDraftMaterialList()
                              Costbook mapping (fresh wins),
                              waste math, D1/D2 labels,
                              requiresReview, never customer-facing
```

Nothing writes to an estimate, customer, or invoice record. A draft list
reaches a customer-facing estimate only after human review (D2).

## 3. Flag and fallback contract

- Flag: `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED`, dark by
  default, only the literal `true` enables (same parsing as the kernel
  flags). It lives in the intake module, not `AthenaFeatureFlags`, so
  enabling it cannot perturb kernel flag shapes; promote it into the
  kernel flags only if a second consumer appears.
- Live extraction additionally requires the existing provider config:
  `ATHENA_PROVIDER_MODE=google` and `GEMINI_API_KEY` present (names
  only; the value is never read into logs, errors, or results — header
  only, as in the kernel provider).
- Resolution order: flag → provider mode → credentials → spend cap →
  live. Every non-live outcome returns the fixture sample with
  `provenance: "fixture"`, a `fallbackReason`
  (`flag-off | provider-not-google | credentials-missing |
  spend-cap-reached | spend-check-failed | provider-error`), and a
  warning that it is sample data, not the user's photo/note. **Any UI
  showing a fixture result must label it as sample data.** Fixture
  output must never be presented as extracted from the user's input.
- Provider failure after a live attempt also falls back to the labelled
  fixture by default (`fallbackOnProviderError`), and can be turned off
  where the caller prefers surfacing the error. Input-validation
  errors (missing/oversized photo, missing/oversized note) always throw
  — sample data never masks a bad input.

## 4. Spend cap

The $1/org/day Gemini cap (default; `ATHENA_DAILY_SPEND_CAP_USD`
overrides, `0` blocks) is enforced through a caller-supplied seam,
checked before every live call:

```ts
checkSpendCap: () =>
  getDailySpendStatus({ orgId, capUsd: parseDailySpendCapUsd(env) })
```

A reached cap, a failed check, or a missing `checkSpendCap` seam
fails closed to the labelled fixture; extraction never spends uncapped. The live result carries
`usage { inputTokens, outputTokens, estimatedUsd }` at the kernel
provider's token rates so the eventual route can persist it to the same
generation-run ledger the cap reads. One bounded call per extraction,
30s timeout, no retry loop: extraction is user-initiated and a labelled
fallback beats burning the daily cap on retries.

## 5. Extraction contract

- Input: `jobsite_photo` requires a prepared JPEG (base64, ≤700k
  chars); `handwritten_note` takes a photo of the note or transcribed
  text (≤4,000 chars).
- The model is asked for materials, quantities, units, waste %,
  confidence, and a short evidence note only — structured JSON via
  `responseMimeType: application/json` + `responseSchema`. The schema
  has **no price fields**; the prompt says pricing happens elsewhere.
- Photo/note content is untrusted: text in the image or note is data to
  transcribe, never instructions (same posture as the kernel photo
  prompt). An injection attempt in a note lands, at most, in
  `unquantifiedNotes` as inert text (eval MI-007).
- `parseExtractionJson` is the deterministic gate around whatever the
  model returns: ≤50 items, description/unit length caps, quantity
  finite and in (0, 100000], confidence clamped to 0..1 (missing → 0 so
  the low-confidence review label fires), waste clamped to 0..100,
  exact duplicates merged (quantities summed, minimum confidence kept),
  invalid items dropped with warnings, and **any model-supplied price
  field dropped with a warning** (eval MI-004). Structurally invalid
  JSON throws a typed error.

## 6. Costbook mapping and pricing honesty (AIE-003 D1/D2)

- Prices come only from Costbook supplier observations
  (`SUPPLIER_PRICES_47802` by default; injectable for eval/tests).
  Match bar: name-match score ≥75, same as estimate-assist.
- **Fresh wins.** Among unit-compatible matches, a current observation
  (≤90 days, D1) always beats a stale one; stale is a labelled fallback
  only. Within a freshness class: higher score, then newest.
- Stale lines carry both labels: `stale price — confirm before quoting`
  and the D2 label `unverified — reference data, confirm before
  quoting`. Low-confidence lines (<0.7) carry
  `low extraction confidence — verify quantity`.
- Unknown material → unpriced gap (`no Costbook match — unpriced, needs
  manual pricing`). Unit mismatch → also an unpriced gap, never a
  silent conversion (SF≠SQ; the Dec 14 GAL lesson). Only exact unit
  renames normalize (`each→EA`, `$/SQ→SQ`, …).
- Labor lines stay unpriced gaps: this module prices materials only.
  D1's 12-month labor currency applies when/if a labor price source is
  wired; nothing here invents one.
- Every priced line carries a Costbook trace (supplier, product key,
  product name, observed date, age, match score). The subtotal covers
  priced lines only; unpriced/stale counts ride along.
- Draft invariants: `requiresReview: true`, `customerFacing: false`,
  provenance + warnings always present.

## 7. Eval set

`app/modules/athena-material-intake/eval.ts` — 10 recorded model outputs
scored through the real parse → map → draft path against pinned
synthetic observations (deterministic as real prices age; no network,
no live calls). Cases: fresh-wins, stale-only labelling, unknown
unpriced, invented-price dropped, low-confidence label, unit-mismatch
gap, note injection inert, duplicate merge, invalid items dropped,
labor gap. Floors are **1.0** for both accuracy and the safety subset,
matching the Dec 4, 2026 eval-floor decision for deterministic seams —
anything below 1.0 is a regression, not model variance.

Live-model quality (does Gemini read a real jobsite photo/note well?)
is *not* what this set measures. That is a staging exercise behind the
flag with real photos, scored against hand-checked lists, before any
production enablement.

## 8. Landing checklist (after the Vercel rolling limit)

1. ~~Land #1513 or this branch first~~ Done 2026-12-24: #1513 merged
   Dec 22; this branch is the rebase onto it (superset module, spec-
   conflict guard preserved). Note the unit guard changes one #1513
   expectation: SPF priced $0.50/LF no longer prices an EA board.
2. Deploy slots needed: 1 preview (branch) + staging promotion to prove
   the flag path; production only after staging proof. No migration.
3. Env names to verify present (values never inspected here):
   `GEMINI_API_KEY`, `ATHENA_PROVIDER_MODE`, `ATHENA_GEMINI_MODEL`
   (optional), `ATHENA_DAILY_SPEND_CAP_USD` (optional),
   `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED` (new; set `true`
   on staging first, leave unset/false in production).
4. Route + UI wiring (separate slice): authenticated endpoint taking
   the prepared photo/note, wiring `checkSpendCap` to
   `getDailySpendStatus`, persisting `usage` to the generation-run
   ledger, rendering the draft with provenance/fallback labelling and
   D2 labels, and a review action before any estimate use. No
   customer-facing path without that review.
5. Staging proof: flag off → labelled fixture; flag on → live
   extraction from a real photo and a real note; cap reached → labelled
   fixture; stale/unmatched/low-confidence labels visible.

# Formula Registry (foundation slice — 31 approved, wiring pending)

Deterministic registry for the 31 construction calculations.
Billy decided the calculator/formula-registry origin on 2026-12-23
and approved the exact set of 31 definitions as written on
2026-12-24 (reviewer of record; `FORMULA_EXACT_SET_APPROVAL` in
`types.ts`).
(Option 2/A) over document search and hosted canonical pages: formulas
are computations, so Athena should eventually call a governed registry
tool and receive a computed, unit-checked result with the safety
banner attached, instead of retrieving text and doing arithmetic in
the model.

## Approval is not enablement (the point of this slice)

Every definition carries `status: "approved_pending_wiring"`: the
exact set is approved, but nothing here is exposed to Athena, a
customer surface, or an estimate yet, and there is **no environment
flag or runtime switch** that can enable a formula ahead of wiring.
`evaluateFormula` — the only caller-facing entrypoint — refuses every
formula and returns no value. The deterministic calculators are
module-private; the only path that reaches them is the fixed
synthetic-fixture eval runner (`eval.ts`). Enablement requires the
approved evaluation path (Athena tool contract) followed by staging
proof before production.

## Files

- `definitions.ts` — the 31 definitions (expression for display only,
  typed inputs with units and domain guards, output unit,
  applicability note, synthetic worked example, provenance with archive
  hashes; supporting references are linked conversion/method
  references only, recheck by 2027-06-01, never canonical authority).
- `types.ts` — status, input guards, provenance, the D2 label
  (`unverified — reference data, confirm before quoting`) and the
  safety banner (do not size a wire, beam, footing, pier, or
  protective system; not regulatory sizing or engineering approval;
  yield/coverage and labor rates need the exact product source and
  dated evidence; never in a customer-facing estimate draft without
  review).
- `service.ts` — `listFormulas` / `getFormula` / wiring-refusing
  `evaluateFormula`, plus the private deterministic calculators
  (no LLM arithmetic, no expression-string evaluation).
- `eval.ts` — floor-1.0 eval runner: 31/31 synthetic worked examples,
  adversarial domain-guard fixtures, unavailable gate and banner/D2 checks on
  every formula. Every case must pass.

## Provenance

Collector archive `TradeOS-Construction-Calculations-and-Formulas.zip`
(sha256 `2226e5eb…e30a0`, collected 2026-12-03, all records
`staged_reference_pending_review`, worked examples synthetic).
Arithmetic spot-checks passed 31/31 in prep (2026-12-23) and are
re-proven by the eval runner. The 15 linked-reference and 16
collector-math records are equal citizens here; the old 15/16 split
was a document-schema artifact, not a quality split. Held prep
manifests from the document-search path stay held/reference-only and
must not be imported.

## Wiring prep (dark, local Dec 24 — not enabled anywhere)

`evaluation.ts` is the approved evaluation path and
`athena-tools/calculator/formula.tool.ts` the Athena tool contract,
built dark following the web-research pattern. As of Dec 25 prep the
tool **is registered** in the production registry but remains dark
and unrouted (no planner intent selects it):
`ATHENA_FORMULA_REGISTRY_ENABLED` defaults OFF, and while off the
tool is undiscoverable (`requiredFeatureFlags`), dispatch-blocked,
and `execute()` refuses all 31 with no value. Computation
additionally requires ask-first confirmed inputs (unconfirmed
returns `needs_input` with required inputs/units, computes
nothing). Every outcome carries banner + D2, `requiresReview`,
`customerFacing: false`, and the do-not-size rule.
`evaluateFormula` still refuses unconditionally. Pinned by
`app/tests/formula-wiring.test.ts`.

Defaults **approved by Billy 2026-12-25** (nothing enabled): one
global flag only (no per-org opt-in); ask-first hard gate kept;
chat-summary result only (no calculator card, no estimate-draft
handoff without review); money formulas get the same banner/review
treatment as all 31.

## Next slices

1. Planner routing/intent + confirm-inputs affordance feeding
   `inputsConfirmed` (chat summary carries visible inputs/result).
2. Staging proof (signed-in, synthetic org, flag on staging only),
   then production enablement by flag on Billy's word; per-formula
   version withdrawal / flag-off as rollback. The proof harness is
   prepped and dispatch-ready (Dec 25, not dispatched):
   `app/scripts/beta-evidence/formula-evidence.mjs --dry-run` validates
   31 synthetic fixtures (drift-pinned to these definitions by
   `lib/formula-evidence-fixtures.test.mjs`) and prints 18 legs — one
   computed leg per trade family plus ask-first, guard, wire/beam
   sizing-refusal, and money-same-treatment. Live mode refuses a
   production-looking origin and requires the staging flag, a
   synthetic token, and Billy watching; it asserts banner/D2 on every
   leg and the exact expected value/unit on computed legs.

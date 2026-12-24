# Formula Registry (foundation slice — all 31 formulas HELD)

Deterministic registry for the 31 held construction calculations.
Billy decided the calculator/formula-registry origin on 2026-12-23
(Option 2/A) over document search and hosted canonical pages: formulas
are computations, so Athena should eventually call a governed registry
tool and receive a computed, unit-checked result with the safety
banner attached, instead of retrieving text and doing arithmetic in
the model.

## Held gate (the point of this slice)

Every definition carries `status: "held_pending_exact_set_approval"`.
Nothing here is exposed to Athena, a customer surface, or an estimate,
and there is **no environment flag or runtime switch** that can enable
a held formula. `evaluateFormula` — the only caller-facing entrypoint —
refuses every held formula and returns no value. The deterministic
calculators are module-private; the only path that reaches them is the
fixed synthetic-fixture eval runner (`eval.ts`). Enabling anything
requires Billy's exact-set approval (reviewer of record) landing as a
reviewed code change that records the approved set, followed by
staging proof before production.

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
- `service.ts` — `listFormulas` / `getFormula` / held-refusing
  `evaluateFormula`, plus the private deterministic calculators
  (no LLM arithmetic, no expression-string evaluation).
- `eval.ts` — floor-1.0 eval runner: 31/31 synthetic worked examples,
  adversarial domain-guard fixtures, held gate and banner/D2 checks on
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

## Next slices (not in this PR)

1. Billy exact-set approval of the 31 definitions as written
   (or amendments), recorded in code with the approval reference.
2. Approved evaluation path + Athena tool contract (ask-first, visible
   inputs/result, banner + D2 on every result, review before quoting).
3. Staging proof, then production enablement; per-formula version
   withdrawal / registry flag-off as rollback.

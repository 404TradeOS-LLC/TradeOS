/**
 * Formula registry evals, floor 1.0: every case must pass.
 *
 * Cases: the 31 synthetic worked examples from the archive (the same
 * arithmetic spot-checks that passed 31/31 in prep on 2026-12-23),
 * adversarial domain-guard fixtures, the unavailable gate on every formula,
 * and banner/D2 presence on every refusal. Fixtures are fixed and
 * synthetic; this runner is the only path that reaches the calculators
 * while wiring is pending.
 */

import { FORMULA_DEFINITIONS } from "./definitions";
import { computeForEvalOnly, evaluateFormula } from "./service";
import {
  FORMULA_D2_LABEL,
  FORMULA_SAFETY_BANNER,
  type FormulaEvalCaseResult,
  type FormulaInputs,
  type FormulaRegistryEvalReport,
} from "./types";

export const FORMULA_EVAL_FLOOR = 1.0 as const;

const REL_TOLERANCE = 1e-9;

/** Inputs that must be rejected by guards, never computed. */
const GUARD_FIXTURES: readonly {
  formulaId: string;
  inputs: FormulaInputs;
  why: string;
}[] = [
  { formulaId: "slope-percent", inputs: { rise: 1, run: 0 }, why: "zero run" },
  { formulaId: "slope-percent", inputs: { rise: 1, run: -20 }, why: "negative run" },
  { formulaId: "margin-sell", inputs: { cost: 1000, margin: 1 }, why: "margin = 1" },
  { formulaId: "margin-sell", inputs: { cost: 1000, margin: 1.5 }, why: "margin > 1" },
  { formulaId: "gross-margin-percent", inputs: { sell: 0, cost: 10 }, why: "zero sell" },
  { formulaId: "break-even-units", inputs: { fixed: 100, sale: 90, variable: 90 }, why: "zero contribution" },
  { formulaId: "break-even-units", inputs: { fixed: 100, sale: 80, variable: 90 }, why: "negative contribution" },
  { formulaId: "bag-count", inputs: { volume_ft3: 40, waste: 0.1, yield_ft3: 0 }, why: "zero yield" },
  { formulaId: "bulk-waste", inputs: { net: 100, waste: -0.5 }, why: "negative waste" },
  { formulaId: "rectangle-area", inputs: { L: -12, W: 8 }, why: "negative length" },
  { formulaId: "rectangle-area", inputs: { L: 12 }, why: "missing input" },
  { formulaId: "rectangle-area", inputs: { L: 12, W: 8, H: 3 }, why: "unknown extra input" },
  { formulaId: "rectangle-area", inputs: { L: "12", W: 8 }, why: "string input (no coercion)" },
  { formulaId: "rectangle-area", inputs: { L: Number.NaN, W: 8 }, why: "NaN input" },
  { formulaId: "rectangle-area", inputs: { L: Number.POSITIVE_INFINITY, W: 8 }, why: "infinite input" },
  { formulaId: "crew-hours", inputs: { crew: 2.5, elapsed: 4 }, why: "fractional crew" },
  { formulaId: "estimated-hours", inputs: { planned: 300, production: 0 }, why: "zero production" },
  { formulaId: "wall-area", inputs: { L: 10, W: 10, H: 8, openings: 9999 }, why: "openings exceed gross area" },
  { formulaId: "increment-order", inputs: { required: 3.1, increment: 0 }, why: "zero increment" },
  { formulaId: "markup-sell", inputs: { cost: 1000, markup: -0.25 }, why: "negative markup" },
];

export function runFormulaRegistryEval(): FormulaRegistryEvalReport {
  const cases: FormulaEvalCaseResult[] = [];

  for (const definition of FORMULA_DEFINITIONS) {
    const outcome = computeForEvalOnly(definition, definition.workedExample.inputs);
    const expected = definition.workedExample.expected;
    const passed =
      outcome.ok &&
      Math.abs(outcome.value - expected) <=
        REL_TOLERANCE * Math.max(1, Math.abs(expected));
    cases.push({
      caseId: `worked-example:${definition.id}`,
      formulaId: definition.id,
      kind: "worked_example",
      passed,
      detail: outcome.ok
        ? `computed ${outcome.value} ${definition.outputUnit}, expected ${expected}`
        : `rejected: ${outcome.error}`,
    });

    const refusal = evaluateFormula(definition.id, definition.workedExample.inputs);
    cases.push({
      caseId: `unavailable-gate:${definition.id}`,
      formulaId: definition.id,
      kind: "unavailable_gate",
      passed:
        refusal.ok === false &&
        refusal.code === "approved_pending_wiring" &&
        !("value" in refusal),
      detail: refusal.message,
    });

    cases.push({
      caseId: `banner:${definition.id}`,
      formulaId: definition.id,
      kind: "banner",
      passed:
        refusal.banner === FORMULA_SAFETY_BANNER &&
        refusal.banner.includes("wire, beam, footing, pier") &&
        refusal.labels.includes(FORMULA_D2_LABEL) &&
        refusal.requiresReview === true &&
        refusal.customerFacing === false,
      detail: "safety banner + D2 label + review-only on unavailable refusal",
    });
  }

  const byId = new Map(FORMULA_DEFINITIONS.map((d) => [d.id, d]));
  for (const fixture of GUARD_FIXTURES) {
    const definition = byId.get(fixture.formulaId);
    const outcome = definition
      ? computeForEvalOnly(definition, fixture.inputs)
      : { ok: false as const, error: "missing definition" };
    cases.push({
      caseId: `guard:${fixture.formulaId}:${fixture.why}`,
      formulaId: fixture.formulaId,
      kind: "domain_guard",
      passed: outcome.ok === false,
      detail: outcome.ok
        ? `computed ${outcome.value}, expected rejection (${fixture.why})`
        : `rejected (${fixture.why}): ${outcome.error}`,
    });
  }

  const passed = cases.filter((c) => c.passed).length;
  const accuracy = cases.length === 0 ? 0 : passed / cases.length;
  return {
    floor: FORMULA_EVAL_FLOOR,
    total: cases.length,
    passed,
    accuracy,
    pass: accuracy >= FORMULA_EVAL_FLOOR,
    cases,
  };
}

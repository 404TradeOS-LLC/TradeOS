/**
 * Approved evaluation path for the formula registry (wiring slice,
 * prep Dec 24, 2026 — LOCAL/DARK, not enabled anywhere).
 *
 * Billy approved all 31 definitions as written on 2026-12-24
 * (FORMULA_EXACT_SET_APPROVAL). This module is the only caller-facing
 * path that may compute, and only when BOTH gates pass:
 *
 *   1. Enablement flag ON. The caller passes `enabled` explicitly
 *      (the Athena tool resolves it from ATHENA_FORMULA_REGISTRY_ENABLED,
 *      default OFF — see athena-kernel/configuration.ts). Flag off
 *      refuses every formula with no value, exactly like the
 *      foundation slice. Registration/routing alone never computes.
 *   2. Ask-first inputs. `inputsConfirmed` must be true, meaning the
 *      contractor has seen and confirmed the exact input values and
 *      units. Otherwise this returns `needs_input` listing every
 *      required input with its unit and computes nothing — Athena
 *      must ask, never guess a dimension, yield, coverage, or rate.
 *
 * Every outcome — computed, needs-input, or refused — carries the D2
 * label and the safety banner verbatim, is review-only
 * (`requiresReview: true`, `customerFacing: false`), and repeats the
 * do-not-size rule: never choose/size a wire, beam, footing, pier, or
 * protective system from a registry result, and never place a result
 * in a customer-facing estimate draft without review.
 *
 * Arithmetic stays deterministic TypeScript in service.ts; the display
 * `expression` string is never parsed or evaluated, and no LLM does
 * arithmetic. `evaluateFormula` in service.ts still refuses
 * unconditionally — this gated path does not loosen it.
 */

import { getFormula, computeGuardedFormula } from "./service";
import {
  FORMULA_D2_LABEL,
  FORMULA_SAFETY_BANNER,
  type FormulaDefinition,
  type FormulaInputs,
} from "./types";

export interface FormulaEvaluationOptions {
  /** Resolved enablement flag (ATHENA_FORMULA_REGISTRY_ENABLED). Default OFF. */
  enabled: boolean;
  /** Ask-first: contractor saw and confirmed the exact inputs + units. */
  inputsConfirmed: boolean;
}

interface FormulaOutcomeBase {
  formulaId: string;
  labels: readonly [typeof FORMULA_D2_LABEL];
  banner: typeof FORMULA_SAFETY_BANNER;
  requiresReview: true;
  customerFacing: false;
  /** Do-not-size rule, machine-readable on every outcome. */
  doNotSize: true;
}

export interface FormulaComputedResult extends FormulaOutcomeBase {
  ok: true;
  status: "computed";
  version: number;
  title: string;
  trade: string;
  /** Display/provenance only; never evaluated. */
  expression: string;
  /** Echoed confirmed inputs with units, for visible-input rendering. */
  inputs: readonly { name: string; value: number; unit: string }[];
  value: number;
  outputUnit: string;
  applicabilityNote: string;
  provenanceRecordId: string;
}

export interface FormulaNeedsInputResult extends FormulaOutcomeBase {
  ok: false;
  status: "needs_input";
  version: number;
  title: string;
  /** Every required input Athena must ask for, with units. No value. */
  requiredInputs: readonly { name: string; unit: string }[];
  message: string;
}

export interface FormulaEvaluationRefusal extends FormulaOutcomeBase {
  ok: false;
  status: "refused";
  code: "flag_off" | "unknown_formula" | "invalid_inputs";
  message: string;
}

export type FormulaEvaluationResult =
  | FormulaComputedResult
  | FormulaNeedsInputResult
  | FormulaEvaluationRefusal;

function base(formulaId: string): FormulaOutcomeBase {
  return {
    formulaId,
    labels: [FORMULA_D2_LABEL],
    banner: FORMULA_SAFETY_BANNER,
    requiresReview: true,
    customerFacing: false,
    doNotSize: true,
  };
}

function refusal(
  formulaId: string,
  code: FormulaEvaluationRefusal["code"],
  message: string,
): FormulaEvaluationRefusal {
  return { ...base(formulaId), ok: false, status: "refused", code, message };
}

export function evaluateFormulaApproved(
  formulaId: string,
  inputs: FormulaInputs,
  options: FormulaEvaluationOptions,
): FormulaEvaluationResult {
  const definition: FormulaDefinition | null = getFormula(formulaId);
  if (!definition) {
    // Includes sizing asks (e.g. "wire-size"): not in the registry,
    // never computed, banner + do-not-size still attached.
    return refusal(formulaId, "unknown_formula", `Unknown formula: ${formulaId}`);
  }
  if (!options.enabled) {
    return refusal(
      formulaId,
      "flag_off",
      `Formula ${formulaId} v${definition.version} is approved as a ` +
        "registry definition (Billy, 2026-12-24) but the formula " +
        "registry is not enabled (ATHENA_FORMULA_REGISTRY_ENABLED is " +
        "off) pending staging proof.",
    );
  }
  if (!options.inputsConfirmed) {
    return {
      ...base(formulaId),
      ok: false,
      status: "needs_input",
      version: definition.version,
      title: definition.title,
      requiredInputs: definition.inputs.map((i) => ({ name: i.name, unit: i.unit })),
      message:
        `Ask the contractor to confirm every input for ${definition.title} ` +
        `(${definition.inputs.map((i) => `${i.name} in ${i.unit}`).join(", ")}) ` +
        "before computing. Do not guess dimensions, yields, coverage, or rates.",
    };
  }
  const outcome = computeGuardedFormula(definition, inputs);
  if (!outcome.ok) {
    return refusal(formulaId, "invalid_inputs", outcome.error);
  }
  return {
    ...base(formulaId),
    ok: true,
    status: "computed",
    version: definition.version,
    title: definition.title,
    trade: definition.trade,
    expression: definition.expression,
    inputs: definition.inputs.map((spec) => ({
      name: spec.name,
      value: inputs[spec.name] as number,
      unit: spec.unit,
    })),
    value: outcome.value,
    outputUnit: definition.outputUnit,
    applicabilityNote: definition.applicabilityNote,
    provenanceRecordId: definition.provenance.archiveRecordId,
  };
}

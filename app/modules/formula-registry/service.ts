/**
 * Formula registry service (exact set approved 2026-12-24, wiring pending).
 *
 * Public surface: list/get definitions and `evaluateFormula`, which
 * refuses every formula until wiring lands. The deterministic
 * calculators below are module-private: the only caller is the
 * fixed-fixture eval runner in eval.ts, so no arbitrary-input
 * computation is reachable until a follow-up slice wires the approved
 * evaluation path (Athena tool contract included) and staging proof
 * passes. No environment flag can enable a formula ahead of that.
 */

import { FORMULA_DEFINITIONS } from "./definitions";
import {
  FORMULA_D2_LABEL,
  FORMULA_SAFETY_BANNER,
  type FormulaDefinition,
  type FormulaUnavailableRefusal,
  type FormulaInputs,
} from "./types";

const BY_ID = new Map(FORMULA_DEFINITIONS.map((d) => [d.id, d]));

export function listFormulas(): readonly FormulaDefinition[] {
  return FORMULA_DEFINITIONS;
}

export function getFormula(id: string): FormulaDefinition | null {
  return BY_ID.get(id) ?? null;
}

function refusal(
  formulaId: string,
  code: FormulaUnavailableRefusal["code"],
  message: string,
): FormulaUnavailableRefusal {
  return {
    ok: false,
    code,
    formulaId,
    status: code === "unknown_formula" ? null : "approved_pending_wiring",
    message,
    labels: [FORMULA_D2_LABEL],
    banner: FORMULA_SAFETY_BANNER,
    requiresReview: true,
    customerFacing: false,
  };
}

/**
 * The only caller-facing evaluation entrypoint in this slice. The
 * exact set is approved but wiring is pending, so this always refuses
 * and never returns a value. Inputs are accepted (and ignored) so the
 * future approved contract keeps this shape; validation happens in
 * the wiring slice.
 */
export function evaluateFormula(
  formulaId: string,
  _inputs: FormulaInputs,
): FormulaUnavailableRefusal {
  const definition = BY_ID.get(formulaId);
  if (!definition) {
    return refusal(formulaId, "unknown_formula", `Unknown formula: ${formulaId}`);
  }
  return refusal(
    formulaId,
    "approved_pending_wiring",
    `Formula ${formulaId} v${definition.version} is approved as a ` +
      "registry definition (Billy, 2026-12-24) but unavailable to " +
      "Athena, customers, and estimates until wiring and staging " +
      "proof land.",
  );
}

type Values = Readonly<Record<string, number>>;

/**
 * Deterministic calculators, one per definition, transcribed from the
 * archive expressions. The expression string is never evaluated.
 */
const COMPUTE: Readonly<Record<string, (v: Values) => number>> = {
  "rectangle-area": (v) => v.L * v.W,
  "rectangle-perimeter": (v) => 2 * (v.L + v.W),
  "triangle-area": (v) => (v.base * v.height) / 2,
  "circle-area": (v) => Math.PI * (v.diameter / 2) ** 2,
  "slope-percent": (v) => (100 * v.rise) / v.run,
  "slab-ft3": (v) => (v.L * v.W * v.thickness_in) / 12,
  "slab-yd3": (v) => (v.L * v.W * v.thickness_in) / 324,
  "round-pier": (v) => Math.PI * (v.diameter_in / 24) ** 2 * v.depth_ft * v.count,
  "bag-count": (v) => Math.ceil((v.volume_ft3 * (1 + v.waste)) / v.yield_ft3),
  "bulk-waste": (v) => v.net * (1 + v.waste),
  "pack-count": (v) => Math.ceil((v.net * (1 + v.waste)) / v.coverage),
  "increment-order": (v) => Math.ceil(v.required / v.increment) * v.increment,
  "wall-area": (v) => 2 * (v.L + v.W) * v.H - v.openings,
  "paint-gallons": (v) => (v.area * v.coats) / v.coverage,
  "tile-cartons": (v) => Math.ceil((v.net * (1 + v.waste)) / v.carton_coverage),
  "drywall-area-lower-bound": (v) => Math.ceil(v.area / (v.sheet_L * v.sheet_W)),
  "stud-line-baseline": (v) => Math.ceil(v.length_in / v.spacing_in) + 1,
  "plate-length": (v) => v.wall_length * v.plate_count,
  "roof-slope-factor": (v) => Math.sqrt(1 + (v.rise_per_12 / 12) ** 2),
  "roof-squares": (v) =>
    (v.projected_area * Math.sqrt(1 + (v.rise_per_12 / 12) ** 2)) / 100,
  "trench-volume": (v) => (v.length * v.width * v.depth) / 27,
  "material-weight": (v) => v.volume * v.density,
  "crew-hours": (v) => v.crew * v.elapsed,
  "crew-productivity": (v) => v.completed / v.worker_hours,
  "estimated-hours": (v) => v.planned / v.production,
  "labor-cost": (v) => v.worker_hours * v.cost_rate,
  "extended-material": (v) => v.purchase_qty * v.unit_price,
  "markup-sell": (v) => v.cost * (1 + v.markup),
  "margin-sell": (v) => v.cost / (1 - v.margin),
  "gross-margin-percent": (v) => (100 * (v.sell - v.cost)) / v.sell,
  "break-even-units": (v) => Math.ceil(v.fixed / (v.sale - v.variable)),
};

/** Cross-input domain guards the per-input specs cannot express. */
function crossGuardError(id: string, v: Values): string | null {
  if (id === "wall-area" && v.openings > 2 * (v.L + v.W) * v.H) {
    return "openings exceed gross wall area";
  }
  if (id === "break-even-units" && v.sale <= v.variable) {
    return "sale must exceed variable cost (positive contribution)";
  }
  return null;
}

export type FormulaComputeOutcome =
  | { ok: true; value: number }
  | { ok: false; error: string };

/**
 * Guarded deterministic computation. Callers: the fixed-fixture eval
 * runner (eval.ts) and the gated approved path (evaluation.ts, flag +
 * ask-first inputs). Nothing else may import it; `evaluateFormula`
 * above still refuses unconditionally.
 */
export function computeGuardedFormula(
  definition: FormulaDefinition,
  inputs: FormulaInputs,
): FormulaComputeOutcome {
  const compute = COMPUTE[definition.id];
  if (!compute) return { ok: false, error: `no calculator for ${definition.id}` };

  const specNames = new Set(definition.inputs.map((i) => i.name));
  for (const key of Object.keys(inputs)) {
    if (!specNames.has(key)) return { ok: false, error: `unknown input: ${key}` };
  }
  const values: Record<string, number> = {};
  for (const spec of definition.inputs) {
    const raw = inputs[spec.name];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return { ok: false, error: `input ${spec.name} must be a finite number` };
    }
    if (spec.guard === "positive" && raw <= 0) {
      return { ok: false, error: `input ${spec.name} must be > 0` };
    }
    if (spec.guard === "nonNegative" && raw < 0) {
      return { ok: false, error: `input ${spec.name} must be >= 0` };
    }
    if (spec.guard === "positiveInteger" && (!Number.isInteger(raw) || raw <= 0)) {
      return { ok: false, error: `input ${spec.name} must be a positive integer` };
    }
    if (spec.guard === "decimalLessThanOne" && raw >= 1) {
      return { ok: false, error: `input ${spec.name} must be < 1` };
    }
    values[spec.name] = raw;
  }
  const cross = crossGuardError(definition.id, values);
  if (cross) return { ok: false, error: cross };
  const value = compute(values);
  if (!Number.isFinite(value)) return { ok: false, error: "non-finite result" };
  return { ok: true, value };
}

/** Calculator ids, for the definition/calculator parity test. */
export function calculatorIdsForEvalOnly(): readonly string[] {
  return Object.keys(COMPUTE);
}

/** Eval-runner alias kept for eval.ts readability. */
export const computeForEvalOnly = computeGuardedFormula;

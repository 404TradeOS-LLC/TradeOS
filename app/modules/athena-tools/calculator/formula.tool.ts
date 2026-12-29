// Athena formula-registry tool (wiring slice, prep Dec 24, 2026 — DARK).
//
// Billy approved all 31 registry definitions as written on 2026-12-24.
// Registered in createProductionAthenaToolRegistry (Dec 25 prep) and
// planner-routed Dec 26 (athena-router/formulaRequest.ts, exact
// id/title asks only) but DARK: the global
// ATHENA_FORMULA_REGISTRY_ENABLED flag defaults OFF, and while off the
// tool is undiscoverable (requiredFeatureFlags), dispatch-blocked, and
// execute() refuses. Computation additionally requires the contractor
// to have confirmed the exact inputs (ask-first). Registration alone
// can never compute; staging proof + Billy's word precede enablement.
// Defaults approved by Billy 2026-12-25: global flag only (no
// per-org opt-in), ask-first hard gate kept, chat-summary result only
// (no calculator card / estimate-draft handoff), money formulas get
// the same banner/review treatment as all 31.
//
// Read-only by construction: no record is saved, nothing is priced
// into an estimate, nothing faces a customer, nothing is sent. Every
// summary carries the D2 label and safety banner verbatim, the visible
// inputs/result, and the do-not-size rule (never size a wire, beam,
// footing, pier, or protective system from a registry result).
// formulaId is an enum of the 31 approved ids, so sizing asks and
// invented formulas are rejected at the schema, before execution.

import { z } from "zod";
import { defineTool, successResult, warning } from "../../athena-tool-sdk";
import type { AthenaToolDefinition, AthenaWarning } from "../../athena-tool-sdk";
import { FORMULA_DEFINITIONS } from "../../formula-registry/definitions";
import {
  evaluateFormulaApproved,
  type FormulaEvaluationResult,
} from "../../formula-registry/evaluation";
import {
  ATHENA_FORMULA_REGISTRY_FEATURE_FLAG,
  isAthenaFormulaRegistryEnabled,
} from "../../athena-kernel/flags";

export const FORMULA_TOOL_ID = "tradeos.athena.tools.calculator.evaluate-formula";

const FORMULA_IDS = FORMULA_DEFINITIONS.map((d) => d.id) as [string, ...string[]];

export const formulaToolInputSchema = z
  .object({
    formulaId: z.enum(FORMULA_IDS),
    // Numeric inputs keyed by the definition's input names. Domain
    // guards (positive, integer, margin < 1, cross-input) run in the
    // registry service; unknown/missing/string values refuse there.
    inputs: z.record(z.string(), z.number()).default({}),
    // Ask-first gate: true only after the contractor has seen and
    // confirmed the exact values and units. False/absent returns the
    // required-input list and computes nothing.
    inputsConfirmed: z.boolean().default(false),
  })
  .strict();

export type FormulaToolInput = z.infer<typeof formulaToolInputSchema>;
export type FormulaToolData = FormulaEvaluationResult;

export interface FormulaToolDependencies {
  /** Injectable for tests; defaults to the env kill switch (OFF). */
  isEnabled?: () => boolean;
}

function summarize(result: FormulaEvaluationResult): string {
  if (result.status === "computed") {
    const visibleInputs = result.inputs
      .map((i) => `${i.name} = ${i.value} ${i.unit}`)
      .join(", ");
    return [
      `${result.title} (${result.formulaId} v${result.version}): ${visibleInputs} → ${result.value} ${result.outputUnit}.`,
      `Expression: ${result.expression}. ${result.applicabilityNote}`,
      result.banner,
      "Review before quoting; never place this in a customer-facing estimate draft without review.",
    ].join("\n");
  }
  return `${result.message}\n${result.banner}`;
}

export function createFormulaTool(
  deps: FormulaToolDependencies = {},
): AthenaToolDefinition<FormulaToolInput, FormulaToolData> {
  const isEnabled = deps.isEnabled ?? (() => isAthenaFormulaRegistryEnabled());
  return defineTool({
    id: FORMULA_TOOL_ID,
    version: "1.0.0",
    owner: "athena-tools-calculator",
    name: "Calculate (unverified reference)",
    category: "costbook",
    description:
      "Deterministic construction calculations from the approved 31-formula registry (area, volume, takeoff counts, waste, crew/labor, markup/margin). Ask the contractor to confirm every input value and unit first; never guess dimensions, yields, coverage, or rates. Results are unverified reference data, review-only, never customer-facing without review, and must never be used to choose or size a wire, beam, footing, pier, or protective system.",
    permissions: ["costbook.read"],
    risk: "low",
    confirmationPolicy: "never",
    timeoutMs: 5_000,
    idempotency: "not_supported",
    compensationPolicy: "none",
    requiredFeatureFlags: [ATHENA_FORMULA_REGISTRY_FEATURE_FLAG],
    inputSchema: formulaToolInputSchema,
    async execute(input, _aiContext, execution) {
      const result = evaluateFormulaApproved(input.formulaId, input.inputs, {
        enabled: isEnabled(),
        inputsConfirmed: input.inputsConfirmed,
      });
      const warnings: AthenaWarning[] = [];
      if (result.status !== "computed") {
        warnings.push(
          warning({
            code: `athena_formula_${result.status === "needs_input" ? "needs_input" : result.code}`,
            message: result.message,
          }),
        );
      }
      return successResult<FormulaToolData>({
        summary: summarize(result),
        data: result,
        telemetry: { traceId: execution.traceId, executionId: execution.executionId },
        warnings,
      });
    },
  });
}

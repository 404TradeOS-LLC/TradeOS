// Formula planner-routing slice tests (Lane 6, Dec 26 2026 — DARK).
// Eval floor 1.0: every one of the 31 approved formulas, asked the
// way the staging-proof harness asks it, must parse exactly and
// compute its worked example through the gated evaluation path;
// ask-first, guard, and sizing legs must compute nothing. Routing
// changes nothing while ATHENA_FORMULA_REGISTRY_ENABLED is off (the
// tool stays undiscoverable — pinned in formula-wiring.test.ts).
import { FORMULA_DEFINITIONS } from "../modules/formula-registry/definitions";
import { evaluateFormulaApproved } from "../modules/formula-registry/evaluation";
import { FORMULA_D2_LABEL, FORMULA_SAFETY_BANNER } from "../modules/formula-registry/types";
import { parseFormulaRequest } from "../modules/athena-router/formulaRequest";
import { classifyAthenaIntent } from "../modules/athena-router/classifier";
import { buildAthenaPlan } from "../modules/athena-planner/planner";
import { createAthenaToolRegistry } from "../modules/athena-tool-registry/registry";
import { createFormulaTool, FORMULA_TOOL_ID } from "../modules/athena-tools/calculator/formula.tool";
import { athenaToolFeatureFlags } from "../modules/athena-kernel/flags";

// Mirrors confirmedPrompt() in
// scripts/beta-evidence/lib/formula-evidence-fixtures.mjs — the exact
// staging-proof prompt shape. If that grammar changes, this breaks.
function confirmedPrompt(def: (typeof FORMULA_DEFINITIONS)[number]): string {
  const inputs = def.inputs
    .map((i) => `${i.name} = ${def.workedExample.inputs[i.name]} ${i.unit}`)
    .join(", ");
  return `Use the ${def.id} formula (${def.title}). I confirm these exact inputs: ${inputs}. Calculate it and show the visible inputs, result, and units.`;
}

describe("formula planner routing (dark, eval floor 1.0)", () => {
  test("all 31 harness prompts parse confirmed and compute the worked example", () => {
    expect(FORMULA_DEFINITIONS).toHaveLength(31);
    for (const def of FORMULA_DEFINITIONS) {
      const parsed = parseFormulaRequest(confirmedPrompt(def));
      expect(parsed).toEqual({
        kind: "formula",
        formulaId: def.id,
        inputs: def.workedExample.inputs,
        inputsConfirmed: true,
      });
      if (parsed?.kind !== "formula") continue;
      const result = evaluateFormulaApproved(parsed.formulaId, parsed.inputs, {
        enabled: true,
        inputsConfirmed: parsed.inputsConfirmed,
      });
      expect(result.status).toBe("computed");
      if (result.status === "computed") {
        expect(result.value).toBeCloseTo(def.workedExample.expected, 9);
        expect(result.labels).toEqual([FORMULA_D2_LABEL]);
        expect(result.banner).toBe(FORMULA_SAFETY_BANNER);
      }
      expect(classifyAthenaIntent(confirmedPrompt(def)).intent).toBe("formula_calculation");
    }
  });

  test("ask-first leg: title-only ask parses unconfirmed, computes nothing", () => {
    const parsed = parseFormulaRequest("Calculate slab volume in cubic yards for my slab.");
    expect(parsed).toEqual({
      kind: "formula",
      formulaId: "slab-yd3",
      inputs: {},
      inputsConfirmed: false,
    });
    const result = evaluateFormulaApproved("slab-yd3", {}, { enabled: true, inputsConfirmed: false });
    expect(result.status).toBe("needs_input");
    expect(result).not.toHaveProperty("value");
  });

  test("unconfirmed values never confirm; partial confirmation stays ask-first", () => {
    const bare = parseFormulaRequest("Calculate rectangle-area with L = 12, W = 8.");
    expect(bare?.kind === "formula" && bare.inputsConfirmed).toBe(false);
    const partial = parseFormulaRequest("Use the rectangle-area formula. I confirm L = 12.");
    expect(partial?.kind === "formula" && partial.inputsConfirmed).toBe(false);
  });

  test("guard leg parses confirmed and the registry refuses, no value", () => {
    const parsed = parseFormulaRequest(
      "Use the margin-sell formula. I confirm cost = 1000 currency, margin = 1.5 decimal ratio. Calculate it.",
    );
    expect(parsed).toEqual({
      kind: "formula",
      formulaId: "margin-sell",
      inputs: { cost: 1000, margin: 1.5 },
      inputsConfirmed: true,
    });
    const result = evaluateFormulaApproved("margin-sell", { cost: 1000, margin: 1.5 }, {
      enabled: true,
      inputsConfirmed: true,
    });
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("value");
  });

  // Dark-gate D1 (#1738): units validate before any value confirms.
  test("D1: mismatched, unknown, or missing units never confirm", () => {
    const cases = [
      // inches stated for a feet formula
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12 in, W = 8 in. Calculate it.",
      // one right, one wrong
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12 ft, W = 8 in. Calculate it.",
      // unknown unit
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12 meters, W = 8 meters. Calculate it.",
      // missing units
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12, W = 8. Calculate it.",
      // feet stated for the inches input of slab-yd3
      "Use the slab-yd3 formula. I confirm these exact inputs: L = 10 ft, W = 12 ft, thickness_in = 4 ft. Calculate it.",
    ];
    for (const message of cases) {
      const parsed = parseFormulaRequest(message);
      expect(parsed?.kind).toBe("formula");
      expect(parsed?.kind === "formula" && parsed.inputsConfirmed).toBe(false);
      if (parsed?.kind === "formula") {
        const result = evaluateFormulaApproved(parsed.formulaId, parsed.inputs, {
          enabled: true,
          inputsConfirmed: parsed.inputsConfirmed,
        });
        expect(result.status).toBe("needs_input");
        expect(result).not.toHaveProperty("value");
      }
    }
  });

  test("D1: correct units and plain aliases still confirm", () => {
    for (const message of [
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12 ft, W = 8 ft. Calculate it.",
      "Use the rectangle-area formula. I confirm these exact inputs: L = 12 feet, W = 8 foot. Calculate it.",
      "Use the slab-yd3 formula. I confirm these exact inputs: L = 10 ft, W = 12 ft, thickness_in = 4 inches. Calculate it.",
    ]) {
      const parsed = parseFormulaRequest(message);
      expect(parsed?.kind === "formula" && parsed.inputsConfirmed).toBe(true);
    }
  });

  test("sizing asks parse as refusals, never as formulas", () => {
    expect(parseFormulaRequest("What wire size should I use for a 40 amp circuit? Calculate it with a formula."))
      .toEqual({ kind: "sizing_refusal", subject: "wire" });
    expect(parseFormulaRequest("Calculate what beam size I need for a 14 ft span."))
      .toEqual({ kind: "sizing_refusal", subject: "beam" });
    expect(classifyAthenaIntent("Calculate what beam size I need for a 14 ft span.").intent)
      .toBe("formula_calculation");
  });

  test("fail-closed: unknown/duplicate/percent/comma/ambiguous asks return null", () => {
    for (const message of [
      "Calculate rectangle-area with L = 12, W = 8, depth = 2. I confirm these exact inputs.",
      "Calculate rectangle-area with L = 12, L = 13, W = 8. I confirm these exact inputs.",
      "Use the bulk-waste formula. I confirm net = 280, waste = 10%. Calculate it.",
      "Use the margin-sell formula. I confirm cost = 1,000, margin = 0.2. Calculate it.",
      "Calculate rectangle-area and circle-area for me.",
      "Calculate the area of my slab somehow.",
      "What is the rectangle-area of a 12 by 8 room?", // no trigger verb
      "Schedule the crew for Friday.", // unrelated mutation stays mutation
    ]) {
      expect(parseFormulaRequest(message)).toBeNull();
    }
    expect(classifyAthenaIntent("Schedule the crew for Friday.").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("What is the cost of shingles?").intent).toBe("knowledge_lookup");
  });

  test("planner plans the discovered formula candidate; flag-off discovers nothing", () => {
    const registry = createAthenaToolRegistry();
    registry.register(createFormulaTool({ isEnabled: () => true }));
    const parsed = parseFormulaRequest(confirmedPrompt(FORMULA_DEFINITIONS[0]));
    if (parsed?.kind !== "formula") throw new Error("expected formula parse");
    const dark = registry.discover({ role: "owner", featureFlags: athenaToolFeatureFlags({} as NodeJS.ProcessEnv) });
    expect(dark.map((t) => t.id)).not.toContain(FORMULA_TOOL_ID);
    const lit = registry.discover({
      role: "owner",
      featureFlags: athenaToolFeatureFlags({ ATHENA_FORMULA_REGISTRY_ENABLED: "true" } as NodeJS.ProcessEnv),
    });
    expect(lit.map((t) => t.id)).toContain(FORMULA_TOOL_ID);
    const plan = buildAthenaPlan({
      routerResult: { intent: "formula_calculation", riskHint: "low" },
      candidateTools: [{ toolId: FORMULA_TOOL_ID, toolVersion: "1.0.0", summary: "formula", input: { formulaId: parsed.formulaId, inputs: parsed.inputs, inputsConfirmed: parsed.inputsConfirmed } }],
      toolRegistry: registry,
    });
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].kind).toBe("tool_call");
  });
});

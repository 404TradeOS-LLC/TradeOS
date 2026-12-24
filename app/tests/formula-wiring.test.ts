// Formula-registry wiring slice tests (prep Dec 24, 2026 — DARK).
// Pins: flag-off refuses all 31 with no value; ask-first needs_input
// computes nothing; flag-on + confirmed inputs computes all 31 worked
// examples with banner + D2 + review-only + do-not-size; guards still
// reject; sizing/unknown ids refuse; the Athena tool is NOT in the
// production registry; foundation evaluateFormula still refuses.
import { FORMULA_DEFINITIONS } from "../modules/formula-registry/definitions";
import { evaluateFormulaApproved } from "../modules/formula-registry/evaluation";
import { evaluateFormula } from "../modules/formula-registry/service";
import {
  FORMULA_D2_LABEL,
  FORMULA_SAFETY_BANNER,
} from "../modules/formula-registry/types";
import { getAthenaFlags } from "../modules/athena-kernel/configuration";
import {
  createFormulaTool,
  FORMULA_TOOL_ID,
  formulaToolInputSchema,
} from "../modules/athena-tools/calculator/formula.tool";
import { readFileSync } from "fs";
import { join } from "path";

const EXECUTION = {
  executionId: "exec-1",
  requestId: "req-1",
  traceId: "trace-1",
  orgId: "org-1",
  actor: { type: "user", id: "user-1" },
  role: "owner",
  deadline: new Date(Date.now() + 30_000),
  cancellationSignal: new AbortController().signal,
  featureFlags: ["athena-formula-registry"],
} as never;

function expectBannered(result: {
  banner: string;
  labels: readonly string[];
  requiresReview: boolean;
  customerFacing: boolean;
  doNotSize: boolean;
}) {
  expect(result.banner).toBe(FORMULA_SAFETY_BANNER);
  expect(result.banner).toContain("wire, beam, footing, pier");
  expect(result.banner).toContain("protective system");
  expect(result.labels).toEqual([FORMULA_D2_LABEL]);
  expect(result.requiresReview).toBe(true);
  expect(result.customerFacing).toBe(false);
  expect(result.doNotSize).toBe(true);
}

describe("approved evaluation path (dark)", () => {
  test("flag defaults OFF and flag-off refuses every formula, no value", () => {
    expect(getAthenaFlags({} as NodeJS.ProcessEnv).formulaRegistryEnabled).toBe(false);
    expect(
      getAthenaFlags({ ATHENA_FORMULA_REGISTRY_ENABLED: "yes" } as NodeJS.ProcessEnv)
        .formulaRegistryEnabled,
    ).toBe(false);
    for (const def of FORMULA_DEFINITIONS) {
      const result = evaluateFormulaApproved(def.id, def.workedExample.inputs, {
        enabled: false,
        inputsConfirmed: true,
      });
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty("value");
      if (result.status === "refused") expect(result.code).toBe("flag_off");
      expectBannered(result);
    }
  });

  test("ask-first: unconfirmed inputs return needs_input, compute nothing", () => {
    for (const def of FORMULA_DEFINITIONS) {
      const result = evaluateFormulaApproved(def.id, def.workedExample.inputs, {
        enabled: true,
        inputsConfirmed: false,
      });
      expect(result.ok).toBe(false);
      expect(result.status).toBe("needs_input");
      expect(result).not.toHaveProperty("value");
      if (result.status === "needs_input") {
        expect(result.requiredInputs.map((i) => i.name)).toEqual(
          def.inputs.map((i) => i.name),
        );
        expect(result.requiredInputs.every((i) => i.unit.length > 0)).toBe(true);
      }
      expectBannered(result);
    }
  });

  test("flag-on + confirmed inputs computes all 31 worked examples", () => {
    for (const def of FORMULA_DEFINITIONS) {
      const result = evaluateFormulaApproved(def.id, def.workedExample.inputs, {
        enabled: true,
        inputsConfirmed: true,
      });
      expect(result.ok).toBe(true);
      if (result.status !== "computed") continue;
      expect(result.value).toBeCloseTo(def.workedExample.expected, 9);
      expect(result.outputUnit).toBe(def.outputUnit);
      expect(result.inputs.map((i) => i.name)).toEqual(def.inputs.map((i) => i.name));
      expectBannered(result);
    }
  });

  test("domain guards and unknown/sizing ids refuse with banner, no value", () => {
    const guard = evaluateFormulaApproved(
      "margin-sell",
      { cost: 1000, margin: 1 },
      { enabled: true, inputsConfirmed: true },
    );
    expect(guard.ok).toBe(false);
    expect(guard).not.toHaveProperty("value");
    if (guard.status === "refused") expect(guard.code).toBe("invalid_inputs");
    expectBannered(guard);

    for (const id of ["wire-size", "beam-size", "footing-size", "nope"]) {
      const result = evaluateFormulaApproved(id, {}, { enabled: true, inputsConfirmed: true });
      expect(result.ok).toBe(false);
      if (result.status === "refused") expect(result.code).toBe("unknown_formula");
      expectBannered(result);
    }
  });

  test("foundation evaluateFormula still refuses unconditionally", () => {
    for (const def of FORMULA_DEFINITIONS) {
      const result = evaluateFormula(def.id, def.workedExample.inputs);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("approved_pending_wiring");
    }
  });
});

describe("Athena formula tool contract (unregistered, dark)", () => {
  test("is NOT registered in the production registry (dark pin)", () => {
    // Source pin instead of importing the registry graph: registration
    // is a later, staging-proof-gated slice, so neither the tool id nor
    // its module may appear in the production registry module.
    const registrySource = readFileSync(
      join(__dirname, "../modules/athena-tools/registry.ts"),
      "utf8",
    );
    expect(registrySource).not.toContain(FORMULA_TOOL_ID);
    expect(registrySource).not.toContain("calculator/formula.tool");
    expect(registrySource).not.toContain("createFormulaTool");
  });

  test("schema admits only the 31 approved ids and no extra fields", () => {
    expect(
      formulaToolInputSchema.safeParse({ formulaId: "rectangle-area", inputs: { L: 12, W: 8 } })
        .success,
    ).toBe(true);
    expect(formulaToolInputSchema.safeParse({ formulaId: "wire-size" }).success).toBe(false);
    expect(
      formulaToolInputSchema.safeParse({ formulaId: "rectangle-area", customerId: "c1" }).success,
    ).toBe(false);
  });

  test("execute: flag-off refuses, ask-first asks, confirmed computes with banner", async () => {
    const dark = createFormulaTool({ isEnabled: () => false });
    const refused = await dark.execute(
      { formulaId: "rectangle-area", inputs: { L: 12, W: 8 }, inputsConfirmed: true },
      {} as never,
      EXECUTION,
    );
    expect(refused.success).toBe(true);
    expect(refused.data?.ok).toBe(false);
    expect(refused.summary).toContain(FORMULA_SAFETY_BANNER);

    const tool = createFormulaTool({ isEnabled: () => true });
    const ask = await tool.execute(
      { formulaId: "rectangle-area", inputs: { L: 12, W: 8 }, inputsConfirmed: false },
      {} as never,
      EXECUTION,
    );
    expect(ask.data?.status).toBe("needs_input");
    expect(ask.summary).toContain("confirm every input");

    const computed = await tool.execute(
      { formulaId: "rectangle-area", inputs: { L: 12, W: 8 }, inputsConfirmed: true },
      {} as never,
      EXECUTION,
    );
    expect(computed.data?.ok).toBe(true);
    if (computed.data?.status === "computed") expect(computed.data.value).toBe(96);
    expect(computed.summary).toContain("L = 12");
    expect(computed.summary).toContain("96 sq ft");
    expect(computed.summary).toContain(FORMULA_SAFETY_BANNER);
    expect(computed.summary).toContain("customer-facing estimate draft without review");
  });
});

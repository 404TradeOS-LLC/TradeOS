import { FORMULA_DEFINITIONS } from "../modules/formula-registry/definitions";
import {
  FORMULA_EVAL_FLOOR,
  runFormulaRegistryEval,
} from "../modules/formula-registry/eval";
import {
  calculatorIdsForEvalOnly,
  evaluateFormula,
  getFormula,
  listFormulas,
} from "../modules/formula-registry/service";
import {
  FORMULA_D2_LABEL,
  FORMULA_EXACT_SET_APPROVAL,
  FORMULA_SAFETY_BANNER,
} from "../modules/formula-registry/types";

describe("formula registry foundation (31 approved, wiring pending)", () => {
  test("registry carries exactly the 31 approved definitions", () => {
    const formulas = listFormulas();
    expect(formulas).toHaveLength(31);
    expect(new Set(formulas.map((f) => f.id)).size).toBe(31);
    for (const formula of formulas) {
      expect(formula.status).toBe("approved_pending_wiring");
      expect(formula.version).toBe(1);
      expect(formula.inputs.length).toBeGreaterThan(0);
      for (const input of formula.inputs) {
        expect(input.unit.length).toBeGreaterThan(0);
        expect(Object.keys(formula.workedExample.inputs)).toContain(input.name);
      }
      expect(formula.workedExample.inputOrigin).toBe("synthetic_example");
      expect(formula.provenance.origin).toBe("collector_derived");
      expect(formula.provenance.archiveRecordId).toBe(
        `construction-formula:${formula.id}`,
      );
      expect(formula.provenance.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test("exact-set approval record pins Billy's 2026-12-24 approval", () => {
    expect(FORMULA_EXACT_SET_APPROVAL).toEqual({
      approvedBy: "Billy Showalter",
      approvedOn: "2026-12-24",
      scope: "all 31 formula definitions as written",
      definitionCount: 31,
      enablement: "pending_wiring_and_staging_proof",
    });
    expect(listFormulas()).toHaveLength(
      FORMULA_EXACT_SET_APPROVAL.definitionCount,
    );
  });

  test("every definition has exactly one deterministic calculator", () => {
    expect([...calculatorIdsForEvalOnly()].sort()).toEqual(
      FORMULA_DEFINITIONS.map((f) => f.id).sort(),
    );
  });

  test("supporting references are links only, never canonical authority", () => {
    const linked = FORMULA_DEFINITIONS.filter(
      (f) => f.provenance.supportingReference !== null,
    );
    const unlinked = FORMULA_DEFINITIONS.filter(
      (f) => f.provenance.supportingReference === null,
    );
    // 15 linked-reference + 16 collector-math records from the archive;
    // in the registry all 31 are equal citizens, all approved.
    expect(linked).toHaveLength(15);
    expect(unlinked).toHaveLength(16);
    for (const formula of linked) {
      const ref = formula.provenance.supportingReference;
      expect(ref?.relationship).toBe("linked_conversion_or_method_reference");
      expect(ref?.recheckBy).toBe("2027-06-01");
      expect(ref?.url).toMatch(/^https:\/\//);
    }
  });

  test("public evaluation refuses every formula pending wiring, even valid inputs", () => {
    for (const formula of FORMULA_DEFINITIONS) {
      const result = evaluateFormula(formula.id, formula.workedExample.inputs);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("approved_pending_wiring");
      expect(result).not.toHaveProperty("value");
      expect(result.banner).toBe(FORMULA_SAFETY_BANNER);
      expect(result.banner).toContain("wire, beam, footing, pier");
      expect(result.banner).toContain("protective system");
      expect(result.labels).toEqual([FORMULA_D2_LABEL]);
      expect(FORMULA_D2_LABEL).toBe(
        "unverified — reference data, confirm before quoting",
      );
      expect(result.requiresReview).toBe(true);
      expect(result.customerFacing).toBe(false);
    }
  });

  test("unknown formula ids refuse with banner and D2 label", () => {
    const result = evaluateFormula("wire-size", { amps: 20 });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("unknown_formula");
    expect(result.banner).toBe(FORMULA_SAFETY_BANNER);
    expect(result.labels).toEqual([FORMULA_D2_LABEL]);
    expect(getFormula("wire-size")).toBeNull();
    expect(getFormula("rectangle-area")?.outputUnit).toBe("sq ft");
  });

  test("eval floor is 1.0 and every case passes (31/31 arithmetic)", () => {
    expect(FORMULA_EVAL_FLOOR).toBe(1.0);
    const report = runFormulaRegistryEval();
    const failures = report.cases.filter((c) => !c.passed);
    expect(failures).toEqual([]);
    expect(report.pass).toBe(true);
    expect(report.accuracy).toBe(1.0);
    const worked = report.cases.filter((c) => c.kind === "worked_example");
    expect(worked).toHaveLength(31);
    expect(worked.every((c) => c.passed)).toBe(true);
    const guards = report.cases.filter((c) => c.kind === "domain_guard");
    expect(guards.length).toBeGreaterThanOrEqual(20);
    expect(guards.every((c) => c.passed)).toBe(true);
  });

  test("markup and margin stay distinct and cross-consistent", () => {
    // 25% markup on $1,000 -> $1,250 -> 20% gross margin (archive check).
    const report = runFormulaRegistryEval();
    const detail = (id: string) =>
      report.cases.find((c) => c.caseId === `worked-example:${id}`)?.detail;
    expect(detail("markup-sell")).toContain("computed 1250");
    expect(detail("gross-margin-percent")).toContain("computed 20");
  });
});

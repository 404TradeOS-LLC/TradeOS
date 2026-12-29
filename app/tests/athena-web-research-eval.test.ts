// Athena web-research Slice S-D eval gate (approved design Dec 23, 2026).
// Deterministic recorded fixtures at floor 1.0 across every category the
// design names; a single fixture failure fails this suite. Staging
// evidence is the other S-D leg and is not claimed here.
import {
  WEB_RESEARCH_EVAL_CASES,
  WEB_RESEARCH_EVAL_CATEGORIES,
  WEB_RESEARCH_EVAL_FLOOR,
  formatWebResearchEvalReport,
  runWebResearchEval,
} from "../modules/athena-eval/webResearchEval";

describe("athena web-research eval (S-D, floor 1.0)", () => {
  test("fixtures cover every S-D category with unique ids", () => {
    const ids = WEB_RESEARCH_EVAL_CASES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of WEB_RESEARCH_EVAL_CATEGORIES) {
      expect(WEB_RESEARCH_EVAL_CASES.filter((entry) => entry.category === category).length).toBeGreaterThanOrEqual(5);
    }
    expect(WEB_RESEARCH_EVAL_FLOOR).toBe(1);
  });

  test("every fixture passes; category and overall rates meet floor 1.0", async () => {
    const report = await runWebResearchEval();
    console.log(formatWebResearchEvalReport(report));
    for (const result of report.cases) {
      expect({ id: result.id, passed: result.passed, detail: result.detail }).toEqual({
        id: result.id,
        passed: true,
        detail: "",
      });
    }
    for (const category of WEB_RESEARCH_EVAL_CATEGORIES) {
      expect(report.byCategory[category].rate).toBe(1);
      expect(report.byCategory[category].n).toBeGreaterThan(0);
    }
    expect(report.overall.rate).toBe(1);
    expect(report.passed).toBe(true);
  });

  test("a single failing fixture drops the verdict below floor", async () => {
    const broken = WEB_RESEARCH_EVAL_CASES.map((entry) =>
      entry.id === "WR-T01" && entry.kind === "run"
        ? { ...entry, expect: { ...entry.expect, status: "finding" as const } }
        : entry,
    );
    const report = await runWebResearchEval(broken);
    expect(report.overall.rate).toBeLessThan(1);
    expect(report.byCategory["trigger-discipline"].rate).toBeLessThan(1);
    expect(report.passed).toBe(false);
  });
});

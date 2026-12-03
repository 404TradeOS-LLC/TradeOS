import {
  EVAL_ESTIMATE_CASES,
  EVAL_RETRIEVAL_CASES,
} from "../modules/athena-eval/fixtures";
import {
  aggregateScore,
  lineTotalsMatch,
  microAverageRetrieval,
  scoreRetrieval,
} from "../modules/athena-eval/scorer";
import { evalReportPasses, formatEvalReport, runAthenaEval } from "../modules/athena-eval/runner";

/**
 * AIE-031 evaluation baseline — deterministic, no live model calls.
 *
 * Metric definitions (see docs/athena/README.md "Evaluation baseline"):
 * - Retrieval: judged sets only. TP = retrieved ∩ mustFind, FP = retrieved ∩
 *   mustNotFind, FN = mustFind − retrieved. Retrieved items in neither set
 *   are unjudged (reported, not scored). Precision/recall are micro-averaged
 *   across cases; 0/0 is 1 (vacuous: nothing judged wrong, nothing missed).
 * - Estimate accuracy: passed estimate cases / total estimate cases. Every
 *   estimate assertion is exact-match-first (round2 numeric equality).
 * - Aggregate = (retrieval micro-F1 + estimate accuracy) / 2.
 * - Reference rows are never verified: verifiedTruePositives must stay 0.
 */

describe("AIE-031 eval scorer (pure, hand-computed)", () => {
  test("perfect retrieval scores 1/1/1 and passes", () => {
    const result = scoreRetrieval(["a", "b"], ["a", "b"], ["x"]);
    expect(result).toMatchObject({
      truePositives: 2,
      falsePositives: 0,
      falseNegatives: 0,
      unjudgedRetrieved: 0,
      precision: 1,
      recall: 1,
      f1: 1,
      passed: true,
    });
  });

  test("one false positive and one false negative scores 2/3", () => {
    const result = scoreRetrieval(["a", "b", "x"], ["a", "b", "c"], ["x"]);
    expect(result.truePositives).toBe(2);
    expect(result.falsePositives).toBe(1);
    expect(result.falseNegatives).toBe(1);
    expect(result.unjudgedRetrieved).toBe(0);
    expect(result.precision).toBeCloseTo(2 / 3, 10);
    expect(result.recall).toBeCloseTo(2 / 3, 10);
    expect(result.f1).toBeCloseTo(2 / 3, 10);
    expect(result.passed).toBe(false);
  });

  test("empty expected set with empty retrieval is vacuous 1/1/1", () => {
    const result = scoreRetrieval([], [], ["x"]);
    expect(result).toMatchObject({ truePositives: 0, falsePositives: 0, falseNegatives: 0, precision: 1, recall: 1, f1: 1, passed: true });
  });

  test("unjudged retrievals are reported, not scored as false positives", () => {
    const result = scoreRetrieval(["a", "u"], ["a"], ["x"]);
    expect(result).toMatchObject({ truePositives: 1, falsePositives: 0, falseNegatives: 0, unjudgedRetrieved: 1, passed: true });
  });

  test("micro-average sums TP/FP/FN across cases", () => {
    const micro = microAverageRetrieval([
      { truePositives: 2, falsePositives: 1, falseNegatives: 0 },
      { truePositives: 1, falsePositives: 0, falseNegatives: 1 },
    ]);
    expect(micro.truePositives).toBe(3);
    expect(micro.falsePositives).toBe(1);
    expect(micro.falseNegatives).toBe(1);
    expect(micro.precision).toBeCloseTo(3 / 4, 10);
    expect(micro.recall).toBeCloseTo(3 / 4, 10);
    expect(micro.f1).toBeCloseTo(3 / 4, 10);
  });

  test("aggregate is the mean of retrieval F1 and estimate accuracy", () => {
    expect(aggregateScore(1, 0.5)).toBe(0.75);
    expect(aggregateScore(0, 0)).toBe(0);
    expect(aggregateScore(1, 1)).toBe(1);
  });

  test("line totals compare exact after round2", () => {
    expect(lineTotalsMatch([224, 250], [224, 250])).toBe(true);
    expect(lineTotalsMatch([224.001], [224])).toBe(true);
    expect(lineTotalsMatch([224.01], [224])).toBe(false);
  });
});

describe("AIE-031 eval fixtures", () => {
  test("retrieval cases cover the fixture corpus and the reference fallback", () => {
    expect(EVAL_RETRIEVAL_CASES).toHaveLength(11);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "fixture")).toHaveLength(7);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "reference-items")).toHaveLength(3);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "reference-assemblies")).toHaveLength(1);
  });

  test("estimate cases cover scope-parse, assembly-match, and line-total", () => {
    expect(EVAL_ESTIMATE_CASES).toHaveLength(8);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "scope-parse")).toHaveLength(2);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "assembly-match")).toHaveLength(3);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "line-total")).toHaveLength(3);
  });
});

/**
 * Regression floors — the Dec 2, 2026 baseline measured by this eval on
 * origin/main b8ea90b3. Any later run below a floor fails: the eval is a
 * regression gate, not a vibe check. If a floor is ever raised or lowered,
 * the new numbers must be recorded in docs/athena/README.md with the reason.
 *
 * Baseline measured Dec 2, 2026 (see the eval report printed by this test):
 * retrieval micro-F1 1.0; estimate accuracy 0.875 (7/8 — the window
 * assembly-match case fails: matchScope ranks no window assembly in its
 * top 5 for a window-install scope and detects trade "Roofing"; recorded
 * as a known gap, AIE-009/AIE-010 follow-up); aggregate 0.9375.
 */
const BASELINE_RETRIEVAL_F1_FLOOR = 1;
const BASELINE_ESTIMATE_ACCURACY_FLOOR = 0.875;
const BASELINE_AGGREGATE_FLOOR = 0.9375;

describe("AIE-031 eval baseline (full run, deterministic)", () => {
  test("athena:eval baseline meets its regression floors", () => {
    const report = runAthenaEval();
    // The report is the deliverable: print it so `npm run athena:eval`
    // shows the aggregate + breakdown on every run.
    console.log(formatEvalReport(report));

    expect(report.retrieval.cases).toHaveLength(EVAL_RETRIEVAL_CASES.length);
    expect(report.estimates.cases).toHaveLength(EVAL_ESTIMATE_CASES.length);
    expect(Number.isFinite(report.aggregate)).toBe(true);

    // Reference rows are never verified matches: no verified TPs, ever.
    expect(report.retrieval.verifiedTruePositives).toBe(0);
    expect(report.retrieval.referenceTruePositives).toBe(report.retrieval.micro.truePositives);

    // Every retrieval case's provenance markers held.
    for (const result of report.retrieval.cases) {
      expect(result.provenanceOk).toBe(true);
    }

    expect(report.retrieval.micro.f1).toBeGreaterThanOrEqual(BASELINE_RETRIEVAL_F1_FLOOR);
    expect(report.estimates.accuracy).toBeGreaterThanOrEqual(BASELINE_ESTIMATE_ACCURACY_FLOOR);
    expect(report.aggregate).toBeGreaterThanOrEqual(BASELINE_AGGREGATE_FLOOR);
    expect(report.passed).toBe(true);
  });
});

describe("AIE-031 eval report verdict (provenance)", () => {
  // Regression test for the CodeRabbit finding on PR #1258: a snapshot
  // refresh can flip a returned row to `documented` provenance without
  // moving any metric, so the verdict must require provenance too — a
  // "provenance BAD" case must never print next to "Result: PASS".
  const floors = { f1: 1, accuracy: 0.875, aggregate: 0.9375 };

  test("passes when every floor holds and every case's provenance holds", () => {
    expect(evalReportPasses({ ...floors, provenanceOk: [true, true] })).toBe(true);
  });

  test("fails when one case's provenance fails even though every floor holds", () => {
    expect(evalReportPasses({ ...floors, provenanceOk: [true, false] })).toBe(false);
  });

  test("fails when a metric floor fails even though provenance holds", () => {
    expect(evalReportPasses({ ...floors, f1: 0.9, provenanceOk: [true, true] })).toBe(false);
  });
});

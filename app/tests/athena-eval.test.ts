import {
  EVAL_DOCUMENT_CASES,
  EVAL_ESTIMATE_CASES,
  EVAL_RETRIEVAL_CASES,
  EVAL_ROUTING_CASES,
} from "../modules/athena-eval/fixtures";
import {
  aggregateScore,
  lineTotalsMatch,
  microAverageRetrieval,
  rateReport,
  scoreRetrieval,
  wilsonInterval,
} from "../modules/athena-eval/scorer";
import {
  EVAL_AGGREGATE_FLOOR,
  EVAL_ESTIMATE_ACCURACY_FLOOR,
  EVAL_RETRIEVAL_F1_FLOOR,
  EVAL_ROUTING_ACCURACY_FLOOR,
  evalReportPasses,
  formatEvalReport,
  runAthenaEval,
} from "../modules/athena-eval/runner";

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
 * - AIE-019 routing: the incumbent keyword router is scored on 40
 *   contractor messages (RO-001–RO-040) with pinned intent / risk hint /
 *   requested context intents. Intent accuracy is a binomial rate with n
 *   + 95% Wilson interval; risk-hint and context-intents accuracy are
 *   reported the same way but not gated. Routing is NOT part of the
 *   aggregate.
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

describe("AIE-032 eval methodology (uncertainty intervals + sample sizes)", () => {
  test("Wilson 95% interval matches hand-computed values", () => {
    const sevenOfEight = wilsonInterval(7, 8);
    expect(sevenOfEight.lower).toBeCloseTo(0.529105, 6);
    expect(sevenOfEight.upper).toBeCloseTo(0.977583, 6);
    const eightOfEight = wilsonInterval(8, 8);
    expect(eightOfEight.lower).toBeCloseTo(0.675584, 6);
    expect(eightOfEight.upper).toBe(1);
    const noneOfEight = wilsonInterval(0, 8);
    expect(noneOfEight.lower).toBe(0);
    expect(noneOfEight.upper).toBeCloseTo(0.324416, 6);
    const halfOfTen = wilsonInterval(5, 10);
    expect(halfOfTen.lower).toBeCloseTo(0.23659, 5);
    expect(halfOfTen.upper).toBeCloseTo(0.76341, 5);
  });

  test("n=0 carries no information: the interval spans the whole range", () => {
    expect(wilsonInterval(0, 0)).toEqual({ lower: 0, upper: 1 });
    expect(rateReport(0, 0)).toEqual({ rate: 1, n: 0, interval: { lower: 0, upper: 1 } });
  });

  test("every interval stays inside [0, 1] and brackets its rate", () => {
    for (let n = 1; n <= 12; n += 1) {
      for (let k = 0; k <= n; k += 1) {
        const { lower, upper } = wilsonInterval(k, n);
        expect(lower).toBeGreaterThanOrEqual(0);
        expect(upper).toBeLessThanOrEqual(1);
        expect(lower).toBeLessThanOrEqual(k / n);
        expect(k / n).toBeLessThanOrEqual(upper);
        expect(lower).toBeLessThanOrEqual(upper);
      }
    }
  });

  test("rateReport reports the rate alongside its sample size", () => {
    expect(rateReport(7, 8)).toEqual({
      rate: 0.875,
      n: 8,
      interval: { lower: expect.closeTo(0.529105, 6), upper: expect.closeTo(0.977583, 6) },
    });
    expect(rateReport(14, 14).n).toBe(14);
    expect(rateReport(14, 14).interval.lower).toBeCloseTo(0.784683, 6);
  });

  test("micro-average carries precision/recall reports and an F1 interval", () => {
    const micro = microAverageRetrieval([
      { truePositives: 2, falsePositives: 1, falseNegatives: 0 },
      { truePositives: 1, falsePositives: 0, falseNegatives: 1 },
    ]);
    // Precision 3/4 over 4 judged retrievals; recall 3/4 over 4 judged finds.
    expect(micro.precisionReport).toEqual({
      rate: expect.closeTo(3 / 4, 10),
      n: 4,
      interval: { lower: expect.closeTo(0.300636, 6), upper: expect.closeTo(0.954414, 6) },
    });
    expect(micro.recallReport.n).toBe(4);
    expect(micro.recallReport.rate).toBeCloseTo(3 / 4, 10);
    // F1 is monotone in precision and recall, so its interval maps the
    // component interval endpoints through f1; here both are 3/4.
    expect(micro.f1Interval.lower).toBeCloseTo(0.300636, 6);
    expect(micro.f1Interval.upper).toBeCloseTo(0.954414, 6);
    expect(micro.f1Interval.lower).toBeLessThanOrEqual(micro.f1);
    expect(micro.f1).toBeLessThanOrEqual(micro.f1Interval.upper);
  });

  test("vacuous micro-average (no judged items) reports n=0 with a full interval", () => {
    const micro = microAverageRetrieval([]);
    expect(micro.precision).toBe(1);
    expect(micro.recall).toBe(1);
    expect(micro.f1).toBe(1);
    expect(micro.precisionReport).toEqual({ rate: 1, n: 0, interval: { lower: 0, upper: 1 } });
    expect(micro.recallReport).toEqual({ rate: 1, n: 0, interval: { lower: 0, upper: 1 } });
    expect(micro.f1Interval).toEqual({ lower: 0, upper: 1 });
  });
});

describe("AIE-031 eval fixtures", () => {
  test("retrieval cases cover the fixture corpus and the reference fallback", () => {
    expect(EVAL_RETRIEVAL_CASES).toHaveLength(11);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "fixture")).toHaveLength(7);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "reference-items")).toHaveLength(3);
    expect(EVAL_RETRIEVAL_CASES.filter((c) => c.corpus === "reference-assemblies")).toHaveLength(1);
  });

  test("estimate cases cover scope-parse, assembly-match, line-total, stated-total, and document truth-protocol", () => {
    expect(EVAL_ESTIMATE_CASES).toHaveLength(17);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "scope-parse")).toHaveLength(2);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "assembly-match")).toHaveLength(3);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "line-total")).toHaveLength(3);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "stated-total-parse")).toHaveLength(1);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "stated-total-variance")).toHaveLength(4);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "stated-total-truth-protocol")).toHaveLength(3);
    expect(EVAL_ESTIMATE_CASES.filter((c) => c.kind === "document-truth-protocol")).toHaveLength(1);
  });

  test("document retrieval cases cover the shared fixture corpus (AIE-011)", () => {
    expect(EVAL_DOCUMENT_CASES).toHaveLength(11);
  });

  test("routing cases cover every router intent", () => {
    expect(EVAL_ROUTING_CASES).toHaveLength(40);
    const intents = EVAL_ROUTING_CASES.map((c) => c.expectedIntent);
    for (const intent of ["draft_response", "dispatch_overview", "knowledge_lookup", "code_references", "mutate_business_record"]) {
      expect(intents).toContain(intent);
    }
    expect(EVAL_ROUTING_CASES.filter((c) => c.expectedRiskHint === "high")).toHaveLength(7);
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
 *
 * Floors raised Dec 4, 2026 to F1 1.0 / accuracy 1.0 / aggregate 1.0
 * (founder decision: Billy, "use your recommendation for most" — Forge's
 * recommendation was to raise, since the evals measured 1.0 across the
 * board). The Dec 2 baseline numbers above are the history that justified
 * the original floors, not the current bar.
 */
const BASELINE_RETRIEVAL_F1_FLOOR = 1;
const BASELINE_ESTIMATE_ACCURACY_FLOOR = 1;
const BASELINE_AGGREGATE_FLOOR = 1;
/** AIE-019: incumbent keyword-router intent accuracy on 40 routing cases. */
const BASELINE_ROUTING_ACCURACY_FLOOR = 1;

describe("AIE-031 eval baseline (full run, deterministic)", () => {
  test("test floor constants match the runner's exported floor constants", () => {
    // Regression test for the CodeRabbit finding on PR #1290: the
    // at-floor fixture alone catches a runner floor raised above the
    // test floor, but a lowered runner floor passes unless a report or
    // fixture value falls in the gap. Pinning the two sets equal here
    // catches drift in either direction.
    expect(BASELINE_RETRIEVAL_F1_FLOOR).toBe(EVAL_RETRIEVAL_F1_FLOOR);
    expect(BASELINE_ESTIMATE_ACCURACY_FLOOR).toBe(EVAL_ESTIMATE_ACCURACY_FLOOR);
    expect(BASELINE_AGGREGATE_FLOOR).toBe(EVAL_AGGREGATE_FLOOR);
    expect(BASELINE_ROUTING_ACCURACY_FLOOR).toBe(EVAL_ROUTING_ACCURACY_FLOOR);
  });

  test("athena:eval baseline meets its regression floors", () => {
    const report = runAthenaEval();
    // The report is the deliverable: print it so `npm run athena:eval`
    // shows the aggregate + breakdown on every run.
    console.log(formatEvalReport(report));

    expect(report.retrieval.cases).toHaveLength(EVAL_RETRIEVAL_CASES.length);
    expect(report.documents.cases).toHaveLength(EVAL_DOCUMENT_CASES.length);
    expect(report.estimates.cases).toHaveLength(EVAL_ESTIMATE_CASES.length);
    expect(report.routing.cases).toHaveLength(EVAL_ROUTING_CASES.length);
    expect(Number.isFinite(report.aggregate)).toBe(true);

    // Reference rows are never verified matches: no verified TPs, ever.
    expect(report.retrieval.verifiedTruePositives).toBe(0);
    expect(report.retrieval.referenceTruePositives).toBe(report.retrieval.micro.truePositives);

    // Every retrieval case's provenance markers held.
    for (const result of report.retrieval.cases) {
      expect(result.provenanceOk).toBe(true);
    }

    expect(report.retrieval.micro.f1).toBeGreaterThanOrEqual(BASELINE_RETRIEVAL_F1_FLOOR);
    expect(report.documents.micro.f1).toBe(1);
    expect(report.estimates.accuracy).toBeGreaterThanOrEqual(BASELINE_ESTIMATE_ACCURACY_FLOOR);
    expect(report.aggregate).toBeGreaterThanOrEqual(BASELINE_AGGREGATE_FLOOR);
    expect(report.routing.intentAccuracyReport.rate).toBeGreaterThanOrEqual(BASELINE_ROUTING_ACCURACY_FLOOR);
    expect(report.passed).toBe(true);

    // AIE-032: every aggregate rate carries its sample size and a 95%
    // Wilson interval. Baseline: 14 judged TPs, 0 FP, 0 FN (precision and
    // recall both 14/14); estimate accuracy 17/17 (8 original — AM-003
    // fixed Dec 2, 2026, the mixed window + roof-flashing scope now
    // resolves to Windows with a window assembly in the top 5 — plus 8
    // stated-total ST-001–ST-008, fix-list item 17 part 2, plus the
    // AIE-011 document truth-protocol case DOC-TP-001); document
    // retrieval 9 judged TPs, 0 FP, 0 FN (precision and recall both
    // 9/9) in the separate documents section.
    expect(report.retrieval.micro.precisionReport).toEqual({
      rate: 1,
      n: 14,
      interval: { lower: expect.closeTo(0.784683, 6), upper: 1 },
    });
    expect(report.retrieval.micro.recallReport).toEqual({
      rate: 1,
      n: 14,
      interval: { lower: expect.closeTo(0.784683, 6), upper: 1 },
    });
    expect(report.retrieval.micro.f1Interval.lower).toBeCloseTo(0.784683, 6);
    expect(report.retrieval.micro.f1Interval.upper).toBe(1);
    expect(report.documents.micro.precisionReport).toEqual({
      rate: 1,
      n: 9,
      interval: { lower: expect.closeTo(0.700847, 6), upper: 1 },
    });
    expect(report.documents.micro.recallReport).toEqual({
      rate: 1,
      n: 9,
      interval: { lower: expect.closeTo(0.700847, 6), upper: 1 },
    });
    expect(report.documents.micro.f1Interval.lower).toBeCloseTo(0.700847, 6);
    expect(report.documents.micro.f1Interval.upper).toBe(1);
    expect(report.estimates.accuracyReport).toEqual({
      rate: 1,
      n: 17,
      interval: { lower: expect.closeTo(0.815676, 6), upper: 1 },
    });
    // The aggregate interval is the mean of the F1 and accuracy interval
    // endpoints (derived, not a direct binomial interval).
    expect(report.aggregateInterval.lower).toBeCloseTo((0.784683 + 0.815676) / 2, 5);
    expect(report.aggregateInterval.upper).toBe(1);
    expect(report.aggregateInterval.lower).toBeLessThanOrEqual(report.aggregate);
    expect(report.aggregate).toBeLessThanOrEqual(report.aggregateInterval.upper);

    // AIE-019: the incumbent keyword router scores every routing case on
    // intent (40/40). The Wilson lower bound is the honest statement at
    // this n: 40/40 is 95% CI [0.9124, 1.0000], not certainty. Routing
    // is not part of the aggregate, so it cannot move RT-3. Risk-hint
    // and context-intents accuracy are diagnostic, not gated — a correct
    // intent with a wrong hint must not fail this baseline (see the
    // "routing diagnostics are reported, not gated" test below).
    for (const result of report.routing.cases) {
      expect(result.intentCorrect).toBe(true);
    }
    expect(report.routing.intentAccuracyReport).toEqual({
      rate: 1,
      n: 40,
      interval: { lower: expect.closeTo(0.912375, 6), upper: 1 },
    });
    // AIE-019 set growth: two cases (RO-037/RO-038) pin the incumbent's
    // known diagnostic gap — the knowledge branch drops the memory
    // provider, so context-intents accuracy is 38/40 (0.95, 95% CI
    // [0.8350, 0.9862]), not 40/40. Intent and risk-hint stay perfect;
    // the gap is diagnostic, not gated, and it is what a candidate must
    // beat on this axis.
    expect(report.routing.contextIntentsAccuracyReport).toEqual({
      rate: 0.95,
      n: 40,
      interval: { lower: expect.closeTo(0.834958, 6), upper: expect.closeTo(0.98618, 6) },
    });
  });

  test("routing diagnostics are reported, not gated", () => {
    const report = runAthenaEval();
    // Diagnostic calculations are tested for consistency with the cases,
    // not for perfection: each diagnostic report must carry n=40, a rate
    // equal to the fraction of cases with that diagnostic correct, and a
    // 95% interval bracketing that rate. A wrong risk hint on a right
    // intent moves these numbers; it must never fail the baseline gate.
    for (const [reportKey, correctKey] of [
      ["riskHintAccuracyReport", "riskHintCorrect"],
      ["contextIntentsAccuracyReport", "contextIntentsCorrect"],
    ] as const) {
      const diagnostic = report.routing[reportKey];
      const correct = report.routing.cases.filter((c) => c[correctKey]).length;
      expect(diagnostic.n).toBe(40);
      expect(diagnostic.rate).toBe(correct / 40);
      expect(diagnostic.interval.lower).toBeLessThanOrEqual(diagnostic.rate);
      expect(diagnostic.rate).toBeLessThanOrEqual(diagnostic.interval.upper);
    }
  });

  test("printed report shows sample sizes and 95% intervals next to every rate", () => {
    const text = formatEvalReport(runAthenaEval());
    expect(text).toContain("n=14");
    expect(text).toContain("n=9");
    expect(text).toContain("n=17");
    expect(text).toContain("n=40");
    expect(text).toContain("95% CI");
    expect(text).toContain("[0.7847, 1.0000]");
    expect(text).toContain("[0.7008, 1.0000]");
    expect(text).toContain("[0.8157, 1.0000]");
    expect(text).toContain("[0.9124, 1.0000]");
    expect(text).toContain("Routing (AIE-019");
    expect(text).toContain("Documents (AIE-011");
    // Derived ranges (F1, aggregate) propagate component 95% endpoints, so
    // their joint coverage is only bounded below (Bonferroni) — they must
    // never be labelled a 95% CI.
    expect(text).toContain("derived range");
    expect(text).not.toContain("derived 95% CI");
  });
});

describe("AIE-031 eval report verdict (provenance)", () => {
  // Regression test for the CodeRabbit finding on PR #1258: a snapshot
  // refresh can flip a returned row to `documented` provenance without
  // moving any metric, so the verdict must require provenance too — a
  // "provenance BAD" case must never print next to "Result: PASS".
  // These values are a report exactly at the current floors (F1 1.0 /
  // accuracy 1.0 / aggregate 1.0 since the Dec 4, 2026 floor raise) —
  // `evalReportPasses` compares against the module floor constants, so
  // this fixture must track the floors: a report below them fails.
  const floors = { f1: 1, accuracy: 1, aggregate: 1, routingAccuracy: 1, documentsF1: 1 };

  test("passes when every floor holds and every case's provenance holds", () => {
    expect(evalReportPasses({ ...floors, provenanceOk: [true, true] })).toBe(true);
  });

  test("fails when one case's provenance fails even though every floor holds", () => {
    expect(evalReportPasses({ ...floors, provenanceOk: [true, false] })).toBe(false);
  });

  test("fails when a metric floor fails even though provenance holds", () => {
    expect(evalReportPasses({ ...floors, f1: 0.9, provenanceOk: [true, true] })).toBe(false);
  });

  test("fails when routing intent accuracy falls below its floor", () => {
    expect(evalReportPasses({ ...floors, routingAccuracy: 15 / 16, provenanceOk: [true, true] })).toBe(false);
  });

  test("fails when document retrieval F1 falls below its floor", () => {
    expect(evalReportPasses({ ...floors, documentsF1: 8 / 9, provenanceOk: [true, true] })).toBe(false);
  });
});

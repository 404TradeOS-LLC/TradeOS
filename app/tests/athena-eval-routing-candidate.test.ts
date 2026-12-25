import { EVAL_ROUTING_CASES } from "../modules/athena-eval/fixtures";
import {
  buildRoutingCandidatePrompt,
  compareRoutingCandidates,
  createIncumbentRoutingCandidate,
  createModelRoutingCandidate,
  formatRoutingCandidateReport,
  parseRoutingCandidateAnswer,
  resolveRoutingLiveEvalGate,
  runRoutingCandidateEval,
  type EvalRoutingCandidate,
  type EvalRoutingCandidateReport,
} from "../modules/athena-eval/routingCandidate";
import {
  EVAL_ROUTING_ACCURACY_FLOOR,
  runAthenaEval,
} from "../modules/athena-eval/runner";

/**
 * AIE-019 eval-only routing-candidate harness. Offline and
 * deterministic: the incumbent candidate and fake model transports
 * only — no network, no GEMINI_API_KEY, no spend. The live C1 run is
 * manual, opt-in, and supplemental (Volume 12); these tests prove
 * the harness that run will use, including that scoring C0 through
 * it reproduces the deterministic gate's 44/44 at the 1.0 floor.
 */

function fakeReport(
  overrides: Partial<EvalRoutingCandidateReport>,
): EvalRoutingCandidateReport {
  return {
    candidateId: "fake",
    candidateLabel: "fake",
    cases: [],
    notRunCaseIds: [],
    complete: true,
    intentAccuracyReport: { rate: 1, n: 44, interval: { lower: 0.9197, upper: 1 } },
    riskHintAccuracyReport: { rate: 1, n: 44, interval: { lower: 0.9197, upper: 1 } },
    contextIntentsAccuracyReport: {
      rate: 1,
      n: 44,
      interval: { lower: 0.9197, upper: 1 },
    },
    totalEstimatedUsd: 0,
    budgetUsd: 1,
    usageUnknownCount: 0,
    totalLatencyMs: 0,
    ...overrides,
  };
}

describe("AIE-019 routing-candidate harness (eval-only)", () => {
  test("incumbent C0 through the harness reproduces the deterministic gate: 44/44 at floor 1.0", async () => {
    const report = await runRoutingCandidateEval(createIncumbentRoutingCandidate());
    expect(report.complete).toBe(true);
    expect(report.cases).toHaveLength(44);
    expect(EVAL_ROUTING_CASES).toHaveLength(44);
    expect(report.intentAccuracyReport.rate).toBe(1);
    expect(report.intentAccuracyReport.n).toBe(44);
    expect(report.intentAccuracyReport.rate).toBeGreaterThanOrEqual(
      EVAL_ROUTING_ACCURACY_FLOOR,
    );
    expect(report.riskHintAccuracyReport.rate).toBe(1);
    expect(report.contextIntentsAccuracyReport.rate).toBe(1);
    expect(report.totalEstimatedUsd).toBe(0);
    expect(report.cases.every((c) => c.passed)).toBe(true);

    // Parity with the gate itself, case by case — the harness must
    // not drift from runner.ts scoring.
    const gate = runAthenaEval().routing;
    expect(report.intentAccuracyReport).toEqual(gate.intentAccuracyReport);
    expect(report.riskHintAccuracyReport).toEqual(gate.riskHintAccuracyReport);
    expect(report.contextIntentsAccuracyReport).toEqual(
      gate.contextIntentsAccuracyReport,
    );
    for (const [index, gateCase] of gate.cases.entries()) {
      expect(report.cases[index].id).toBe(gateCase.id);
      expect(report.cases[index].actualIntent).toBe(gateCase.actualIntent);
      expect(report.cases[index].passed).toBe(gateCase.passed);
    }
  });

  test("a perfect fake model candidate ties the incumbent; the rule does not call it a win", async () => {
    const byMessage = new Map(EVAL_ROUTING_CASES.map((c) => [c.message, c]));
    const candidate = createModelRoutingCandidate({
      generate: async (prompt) => {
        const message = JSON.parse(
          prompt.slice(prompt.lastIndexOf("Message: ") + "Message: ".length),
        ) as string;
        const expected = byMessage.get(message);
        if (!expected) throw new Error(`unexpected message ${message}`);
        return {
          text: JSON.stringify({
            intent: expected.expectedIntent,
            riskHint: expected.expectedRiskHint,
            requestedContextIntents: expected.expectedRequestedContextIntents,
          }),
          usage: { inputTokens: 200, outputTokens: 30, estimatedUsd: 0.0002 },
        };
      },
    });
    const incumbent = await runRoutingCandidateEval(
      createIncumbentRoutingCandidate(),
    );
    const report = await runRoutingCandidateEval(candidate);
    expect(report.intentAccuracyReport.rate).toBe(1);
    expect(report.complete).toBe(true);
    expect(report.totalEstimatedUsd).toBeCloseTo(44 * 0.0002, 10);
    const comparison = compareRoutingCandidates(incumbent, report);
    expect(comparison.verdict).toBe("tie");
  });

  test("wrong, malformed, and throwing answers all score wrong and stay in n", async () => {
    let call = 0;
    const candidate = createModelRoutingCandidate({
      generate: async () => {
        call += 1;
        if (call === 1) {
          return {
            text: '{"intent":"draft_response","riskHint":"low","requestedContextIntents":[]}',
            usage: { estimatedUsd: 0.001 },
          };
        }
        if (call === 2) return { text: "not json at all" };
        if (call === 3) throw new Error("provider 503");
        return {
          text: '{"intent":"teleport","riskHint":"low","requestedContextIntents":[]}',
        };
      },
    });
    const report = await runRoutingCandidateEval(candidate, {
      cases: EVAL_ROUTING_CASES.slice(0, 4),
    });
    expect(report.cases).toHaveLength(4);
    expect(report.intentAccuracyReport.n).toBe(4);
    expect(report.intentAccuracyReport.rate).toBe(0);
    expect(report.cases[0].actualIntent).toBe("draft_response");
    expect(report.cases[1].actualIntent).toBeNull();
    expect(report.cases[1].detail).toContain("non-JSON");
    expect(report.cases[2].detail).toContain("provider 503");
    expect(report.cases[3].detail).toContain("outside vocabulary");
    expect(report.usageUnknownCount).toBe(3);
  });

  test("budget stop truncates the run and records the not-run cases as blocked", async () => {
    const candidate: EvalRoutingCandidate = {
      id: "spender",
      label: "spender",
      async route() {
        return {
          intent: "draft_response",
          riskHint: "low",
          requestedContextIntents: [],
          reasonCode: "fake",
          usage: { estimatedUsd: 0.4 },
        };
      },
    };
    const report = await runRoutingCandidateEval(candidate, { budgetUsd: 1 });
    // 0.4 + 0.4 + 0.4 = 1.2 crosses the budget on the third case;
    // the harness stops before starting a fourth.
    expect(report.cases).toHaveLength(3);
    expect(report.complete).toBe(false);
    expect(report.notRunCaseIds).toHaveLength(41);
    expect(report.totalEstimatedUsd).toBeCloseTo(1.2, 10);
    expect(formatRoutingCandidateReport(report)).toContain("TRUNCATED");
    const comparison = compareRoutingCandidates(
      fakeReport({}),
      report,
    );
    expect(comparison.verdict).toBe("inconclusive_incomplete_run");
  });

  test("a zero budget runs no cases", async () => {
    const report = await runRoutingCandidateEval(
      createIncumbentRoutingCandidate(),
      { budgetUsd: 0 },
    );
    expect(report.cases).toHaveLength(0);
    expect(report.complete).toBe(false);
    expect(report.notRunCaseIds).toHaveLength(44);
  });

  test("decision rule: strictly higher with non-overlapping intervals wins; overlap does not", () => {
    const weaker = fakeReport({
      intentAccuracyReport: { rate: 0.5, n: 44, interval: { lower: 0.36, upper: 0.64 } },
    });
    const stronger = fakeReport({});
    expect(compareRoutingCandidates(weaker, stronger).verdict).toBe(
      "candidate_strictly_better",
    );
    expect(compareRoutingCandidates(stronger, weaker).verdict).toBe(
      "incumbent_strictly_better",
    );
    const nearMiss = fakeReport({
      intentAccuracyReport: {
        rate: 43 / 44,
        n: 44,
        interval: { lower: 0.8819, upper: 0.996 },
      },
    });
    expect(compareRoutingCandidates(nearMiss, stronger).verdict).toBe(
      "inconclusive_overlap",
    );
  });

  test("prompt names every intent, the context vocabulary, and the message", () => {
    const prompt = buildRoutingCandidatePrompt("Price check on 2x4s");
    for (const intent of [
      "draft_response",
      "dispatch_overview",
      "knowledge_lookup",
      "code_references",
      "mutate_business_record",
    ]) {
      expect(prompt).toContain(intent);
    }
    for (const contextIntent of [
      "knowledge_lookup",
      "costbook_lookup",
      "estimate_review",
      "memory_preferences",
    ]) {
      expect(prompt).toContain(contextIntent);
    }
    expect(prompt).toContain(JSON.stringify("Price check on 2x4s"));
  });

  test("answer parser accepts fenced JSON, dedupes context intents, rejects unknown vocabulary", () => {
    expect(
      parseRoutingCandidateAnswer(
        '```json\n{"intent":"knowledge_lookup","riskHint":"low","requestedContextIntents":["knowledge_lookup","costbook_lookup","costbook_lookup"]}\n```',
      ),
    ).toMatchObject({
      intent: "knowledge_lookup",
      requestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
    });
    expect(() =>
      parseRoutingCandidateAnswer(
        '{"intent":"draft_response","riskHint":"low","requestedContextIntents":["payroll"]}',
      ),
    ).toThrow("outside vocabulary");
    expect(() =>
      parseRoutingCandidateAnswer(
        '{"intent":"draft_response","riskHint":"spicy","requestedContextIntents":[]}',
      ),
    ).toThrow("outside vocabulary");
  });

  test("live gate fails closed without opt-in and key, and never exceeds the daily cap", () => {
    const noOptIn = resolveRoutingLiveEvalGate({});
    expect(noOptIn.allowed).toBe(false);
    if (!noOptIn.allowed) {
      expect(noOptIn.reasons.join(" ")).toContain("ATHENA_ROUTING_LIVE_EVAL=1");
      expect(noOptIn.reasons.join(" ")).toContain("GEMINI_API_KEY");
    }

    const overCap = resolveRoutingLiveEvalGate({
      ATHENA_ROUTING_LIVE_EVAL: "1",
      GEMINI_API_KEY: "present-for-test",
      ATHENA_ROUTING_LIVE_EVAL_BUDGET_USD: "5",
    });
    expect(overCap.allowed).toBe(false);

    const killSwitch = resolveRoutingLiveEvalGate({
      ATHENA_ROUTING_LIVE_EVAL: "1",
      GEMINI_API_KEY: "present-for-test",
      ATHENA_DAILY_SPEND_CAP_USD: "0",
    });
    expect(killSwitch.allowed).toBe(false);

    const allowed = resolveRoutingLiveEvalGate({
      ATHENA_ROUTING_LIVE_EVAL: "1",
      GEMINI_API_KEY: "present-for-test",
      ATHENA_ROUTING_LIVE_EVAL_BUDGET_USD: "0.25",
    });
    expect(allowed).toEqual({ allowed: true, budgetUsd: 0.25 });

    const defaultBudget = resolveRoutingLiveEvalGate({
      ATHENA_ROUTING_LIVE_EVAL: "1",
      GEMINI_API_KEY: "present-for-test",
    });
    expect(defaultBudget).toEqual({ allowed: true, budgetUsd: 1 });
  });

  test("report format carries n, intervals, spend, and the supplemental label", async () => {
    const report = await runRoutingCandidateEval(
      createIncumbentRoutingCandidate(),
    );
    const text = formatRoutingCandidateReport(report);
    expect(text).toContain("supplemental — never the gate");
    expect(text).toContain("Intent accuracy 1.0000 (n=44, 95% CI [");
    expect(text).toContain("RO-044");
  });
});

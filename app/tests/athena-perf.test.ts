import { ATHENA_CONTEXT_BUDGET, ATHENA_PROVIDER_AGGREGATE_BUDGET } from "../modules/athena-context-engine/budget";
import { ATHENA_DEFAULT_MAX_ROUND_TRIPS } from "../modules/athena-kernel/lifecycle";
import { GEMINI_DEFAULT_MODEL, GEMINI_MAX_OUTPUT_TOKENS } from "../modules/athena-kernel/provider";
import { ATHENA_MAX_MESSAGE_LENGTH } from "../modules/athena-kernel/service";
import { ATHENA_DEFAULT_DAILY_SPEND_CAP_USD } from "../modules/athena-kernel/spendCap";
import { ATHENA_MAX_PLAN_TOOL_CALL_STEPS } from "../modules/athena-planner/planner";
import { PERF_BUDGETS } from "../modules/athena-perf/budgets";
import { PERF_PRODUCTION_TOOL_COUNT, PERF_RECORDED_INTENT_FANOUT } from "../modules/athena-perf/fixtures";
import { formatPerfReport, runAthenaPerf } from "../modules/athena-perf/runner";

/**
 * athena:perf performance-budget gate (RT-6) — deterministic, offline.
 *
 * The gate measures the real seams against the budgets in
 * app/modules/athena-perf/budgets.ts and fails closed when a budget is
 * exceeded: context assembly (real assembler + fixture providers),
 * planner + tool fanout (real buildAthenaPlan + fixture tools), model
 * (real budget admission + pinned constants + Fake provider — no live
 * model call, no key, no network). Every rate carries n + a 95% Wilson
 * interval (AIE-032 methodology, reused from athena-eval/scorer.ts).
 *
 * Budget sources are recorded in budgets.ts and in Volume 12
 * (docs/athena/12-testing/README.md, "Performance budgets — athena:perf").
 * Only one budget is proposed, not sourced: max plan tool-call steps (8)
 * — no number exists in repo docs; the reasoning is recorded with the
 * value, and a founder may correct it.
 */

describe("athena:perf budget table (recorded numbers match the code)", () => {
  test("context budgets match the code constants", () => {
    expect(ATHENA_CONTEXT_BUDGET).toEqual({ maxBytes: 131_072, maxEstimatedTokens: 32_768, maxProviderCount: 4 });
    expect(ATHENA_PROVIDER_AGGREGATE_BUDGET).toEqual({ maxBytes: 98_304, maxEstimatedTokens: 24_576, maxProviderCount: 4 });
  });

  test("planner round-trip cap is 2", () => {
    expect(ATHENA_DEFAULT_MAX_ROUND_TRIPS).toBe(2);
  });

  test("model constants are pinned", () => {
    expect(GEMINI_MAX_OUTPUT_TOKENS).toBe(1_024);
    expect(GEMINI_DEFAULT_MODEL).toBe("gemini-3.5-flash-lite");
    expect(ATHENA_DEFAULT_DAILY_SPEND_CAP_USD).toBe(1);
    expect(ATHENA_MAX_MESSAGE_LENGTH).toBe(4_000);
  });

  test("max plan tool-call steps is the proposed 8", () => {
    expect(ATHENA_MAX_PLAN_TOOL_CALL_STEPS).toBe(8);
  });

  test("every recorded budget carries its source and matches the code", () => {
    expect(PERF_BUDGETS.length).toBe(12);
    for (const budget of PERF_BUDGETS) {
      expect(budget.source.length).toBeGreaterThan(0);
      expect(budget.documented).toBe(budget.code);
    }
    const proposed = PERF_BUDGETS.filter((b) => b.status === "proposed");
    expect(proposed.map((b) => b.id)).toEqual(["planner-max-tool-call-steps"]);
  });
});

describe("athena:perf fixtures (recorded production runs)", () => {
  test("recorded intent fanout covers every router intent", () => {
    expect(PERF_RECORDED_INTENT_FANOUT).toHaveLength(5);
    const intents = PERF_RECORDED_INTENT_FANOUT.map((r) => r.intent);
    for (const intent of ["draft_response", "dispatch_overview", "knowledge_lookup", "code_references", "mutate_business_record"]) {
      expect(intents).toContain(intent);
    }
    // Measured production discovery: at most 2 tools per intent.
    expect(Math.max(...PERF_RECORDED_INTENT_FANOUT.map((r) => r.discoveredToolCalls))).toBe(2);
    expect(PERF_RECORDED_INTENT_FANOUT.find((r) => r.intent === "dispatch_overview")?.discoveredToolCalls).toBe(2);
    expect(PERF_RECORDED_INTENT_FANOUT.find((r) => r.intent === "code_references")?.discoveredToolCalls).toBe(1);
    expect(PERF_RECORDED_INTENT_FANOUT.find((r) => r.intent === "mutate_business_record")?.clarifyingQuestions).toBe(1);
  });

  test("production tool count is 23 (5 estimator + 5 dispatcher + 1 scheduling + 4 office + 4 field + 4 costbook)", () => {
    expect(PERF_PRODUCTION_TOOL_COUNT).toBe(23);
  });
});

describe("athena:perf full run (deterministic, offline)", () => {
  test("every budget holds on the recorded runs", async () => {
    const report = await runAthenaPerf();
    // The report is the deliverable: print it so `npm run athena:perf`
    // shows the budgets + measured values on every run.
    console.log(formatPerfReport(report));

    expect(report.cases).toHaveLength(15);
    expect(report.families.context.total).toBe(5);
    expect(report.families.planner.total).toBe(2);
    expect(report.families.model.total).toBe(5);
    expect(report.families["tool-fanout"].total).toBe(2);
    expect(report.families.budgets.total).toBe(1);
    expect(report.passed).toBe(true);

    for (const c of report.cases) {
      expect(c.passed).toBe(true);
    }

    // Compliance is a binomial rate: 15/15, n=15, 95% CI [0.7961, 1.0000].
    // 15/15 is not certainty — the lower bound is the honest statement.
    expect(report.compliance).toEqual({
      rate: 1,
      n: 15,
      interval: { lower: expect.closeTo(0.796111, 6), upper: 1 },
    });
    expect(report.families.context.report).toEqual({
      rate: 1,
      n: 5,
      interval: { lower: expect.closeTo(0.5655, 4), upper: 1 },
    });

    // Spot-check the measured values, not just the verdict.
    const byId = new Map(report.cases.map((c) => [c.id, c]));
    expect(byId.get("CTX-001")?.detail).toContain("providers=4/4");
    expect(byId.get("CTX-002")?.detail).toContain("max_bytes_exceeded");
    expect(byId.get("CTX-003")?.detail).toContain("aggregate_context_provider_limit_exceeded");
    expect(byId.get("CTX-004")?.detail).toContain("aggregate_context_budget_exceeded");
    expect(byId.get("CTX-004")?.detail).toContain("omitted=2");
    expect(byId.get("CTX-005")?.detail).toContain("aggregate_context_budget_exceeded");
    expect(byId.get("CTX-005")?.detail).toContain("tokens=12289+12288=24577/24576");
    expect(byId.get("PLN-001")?.detail).toContain("worst tool_call steps=2/8");
    expect(byId.get("PLN-002")?.detail).toContain("tool_call steps=8/8");
    expect(byId.get("PLN-003")?.detail).toContain("AthenaPlannerError");
    expect(byId.get("PLN-004")?.detail).toContain("cap=2");
    expect(byId.get("MDL-004")?.detail).toContain("network=untouched");
    expect(byId.get("MDL-005")?.detail).toContain("withheld=0");
    expect(byId.get("MDL-005")?.detail).toContain("withheld=1");
    expect(byId.get("BUD-001")?.detail).toContain("12 budgets recorded");
  });

  test("printed report shows sample sizes and 95% intervals next to every rate", async () => {
    const text = formatPerfReport(await runAthenaPerf());
    expect(text).toContain("n=15");
    expect(text).toContain("n=5");
    expect(text).toContain("95% CI");
    expect(text).toContain("[0.7961, 1.0000]");
    expect(text).toContain("Result: PASS");
    expect(text).toContain("no live model calls");
  });
});

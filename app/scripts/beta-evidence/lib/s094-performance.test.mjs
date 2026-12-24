import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BUDGET_OWNER,
  COLD_SEARCH_TERMS,
  CONCURRENT_IN_FLIGHT,
  CONCURRENT_WAVES,
  EXPECTED_PERFORMANCE_BUDGETS,
  INSTANCE_COLD_GAP,
  JOURNEY_SAMPLE_ROUTES,
  assessReadyPerformanceBudgets,
  assessVerdicts,
  evaluateBudget,
  forcedThresholdFixtures,
  nearestRankPercentile,
} from "./s094-performance.mjs";

function readyPayload() {
  return {
    status: "ready",
    slo: {
      performanceBudgets: EXPECTED_PERFORMANCE_BUDGETS.map((budget) => ({ ...budget })),
    },
  };
}

test("exact deployed budget registry passes registry and leakage categories", () => {
  const result = assessReadyPerformanceBudgets(readyPayload(), {
    forbiddenStrings: ["d86d0874-6ba3-4b06-94b6-bd0ae99fe532", "TEST Org"],
  });
  assert.deepEqual(result, { registryProblems: [], leakageProblems: [] });
});

test("missing or drifted budget registry fails closed", () => {
  assert.equal(assessReadyPerformanceBudgets({ status: "ready" }).registryProblems.length, 1);
  const drifted = readyPayload();
  drifted.slo.performanceBudgets[0].p95BudgetMs = 9999;
  drifted.slo.performanceBudgets[1].orgId = "should-not-be-here";
  drifted.slo.performanceBudgets[2].sampleFloor = 1;
  const result = assessReadyPerformanceBudgets(drifted);
  assert.ok(result.registryProblems.some((problem) => problem.includes("journey-today-and-projects")));
  assert.ok(result.registryProblems.some((problem) => problem.includes("journey-customers")));
  assert.ok(result.registryProblems.some((problem) => problem.includes("journey-estimates")));
});

test("nearest-rank percentile math is exact", () => {
  assert.equal(nearestRankPercentile([], 95), null);
  assert.equal(nearestRankPercentile([42], 50), 42);
  const samples = Array.from({ length: 20 }, (_, index) => (index + 1) * 100);
  assert.equal(nearestRankPercentile(samples, 50), 1000);
  assert.equal(nearestRankPercentile(samples, 95), 1900);
  // Order-independent.
  assert.equal(nearestRankPercentile([...samples].reverse(), 95), 1900);
});

test("below sample floor is no_data, never a pass; breach fails closed", () => {
  const journey = EXPECTED_PERFORMANCE_BUDGETS[0];
  const fast = evaluateBudget(journey, Array.from({ length: journey.sampleFloor - 1 }, () => 1));
  assert.equal(fast.status, "no_data");
  assert.equal(fast.samples, journey.sampleFloor - 1);
  const fixtures = forcedThresholdFixtures();
  assert.equal(fixtures.forcedBreach.status, "breach");
  assert.equal(fixtures.belowFloor.status, "no_data");
  const passing = evaluateBudget(journey, Array.from({ length: journey.sampleFloor }, () => 100));
  assert.equal(passing.status, "pass");
  assert.equal(passing.regressionOwner, BUDGET_OWNER);
});

test("cold, warm, and concurrent budgets are separate with distinct floors", () => {
  const byId = new Map(EXPECTED_PERFORMANCE_BUDGETS.map((budget) => [budget.budget, budget]));
  assert.equal(byId.get("costbook-search-cold").sampleFloor, COLD_SEARCH_TERMS.length);
  assert.equal(new Set(COLD_SEARCH_TERMS).size, COLD_SEARCH_TERMS.length);
  assert.equal(
    byId.get("costbook-search-concurrent").sampleFloor,
    CONCURRENT_IN_FLIGHT * CONCURRENT_WAVES,
  );
  assert.ok(byId.get("costbook-search-cold").p95BudgetMs > byId.get("costbook-search-warm").p95BudgetMs);
  for (const budget of EXPECTED_PERFORMANCE_BUDGETS) {
    assert.equal(budget.regressionOwner, BUDGET_OWNER);
    assert.match(budget.failureThreshold, /no_data, never a pass/);
    assert.match(budget.thresholdAction, /no page or notification/i);
  }
});

test("verdict assessment requires every budget passing at floor with reproducible samples", () => {
  const verdicts = EXPECTED_PERFORMANCE_BUDGETS.map((budget) => {
    const samplesMs = Array.from({ length: budget.sampleFloor }, () => 100);
    return { ...evaluateBudget(budget, samplesMs), samplesMs };
  });
  assert.deepEqual(assessVerdicts(verdicts), []);
  const breached = verdicts.map((verdict) => ({ ...verdict }));
  breached[0] = { ...breached[0], status: "breach" };
  assert.ok(assessVerdicts(breached).some((problem) => problem.includes("journey-today-and-projects")));
  const tampered = verdicts.map((verdict) => ({ ...verdict }));
  tampered[1] = { ...tampered[1], p95Ms: 1 };
  assert.ok(assessVerdicts(tampered).some((problem) => problem.includes("do not reproduce")));
  assert.ok(assessVerdicts(verdicts.slice(1)).length > 0);
});

test("journey sample routes cover every journey budget exactly once", () => {
  const journeyBudgets = EXPECTED_PERFORMANCE_BUDGETS.filter((budget) => budget.kind === "journey");
  assert.deepEqual(
    JOURNEY_SAMPLE_ROUTES.map((entry) => entry.budget),
    journeyBudgets.map((budget) => budget.budget),
  );
  for (const entry of JOURNEY_SAMPLE_ROUTES) assert.match(entry.route, /^\/api\/proxy\/[a-z-]+$/);
});

test("instance-cold gap is recorded exact", () => {
  assert.equal(INSTANCE_COLD_GAP.code, "costbook-instance-cold-not-seedable");
  assert.match(INSTANCE_COLD_GAP.detail, /first-hit per distinct query term/);
  assert.match(INSTANCE_COLD_GAP.detail, /not exercised and not asserted/);
});

// Drift guard: the evidence contract must track the shipped registry in
// app/backend/slo.ts. Journey p95 budgets derive from the S076 values
// there; if a budget changes, this test fails until the contract is
// updated in the same change.
test("contract table matches app/backend/slo.ts budget source", () => {
  const sloSource = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../backend/slo.ts"),
    "utf8",
  );
  for (const budget of EXPECTED_PERFORMANCE_BUDGETS) {
    if (budget.kind === "journey") {
      // Journey budgets are derived: id template + S076 p95 source value.
      assert.ok(sloSource.includes("id: `journey-${journeyDef.id}`"));
      assert.ok(
        sloSource.includes(`latencyP95BudgetMs: ${budget.p95BudgetMs.toLocaleString("en-US").replace(",", "_")}`) ||
          sloSource.includes(`latencyP95BudgetMs: ${budget.p95BudgetMs}`),
        `slo.ts missing S076 p95 ${budget.p95BudgetMs} for ${budget.budget}`,
      );
    } else {
      assert.ok(sloSource.includes(`id: "${budget.budget}"`), `slo.ts missing budget ${budget.budget}`);
      assert.ok(sloSource.includes(`name: "${budget.name}"`), `slo.ts missing name ${budget.name}`);
    }
  }
  assert.ok(sloSource.includes(`const OWNER = "${BUDGET_OWNER}"`));
});

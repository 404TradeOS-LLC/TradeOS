import assert from "node:assert/strict";
import test from "node:test";
import {
  JOURNEY_P95_MS,
  PAGE_BUDGETS,
  RENDERED_OVERHEAD_MS,
  RENDERED_SAMPLE_FLOOR,
  UNBUDGETED_PAGES,
  assessPageVerdicts,
  evaluatePageSamples,
} from "./perf-pages.mjs";
import { EXPECTED_PERFORMANCE_BUDGETS } from "./s094-performance.mjs";

test("formula reproduces the shipped S094 rendered-Today budget exactly", () => {
  // today-and-projects journey p95 2000 + overhead = shipped 5000/2500.
  assert.equal(JOURNEY_P95_MS["today-and-projects"] + RENDERED_OVERHEAD_MS, 5000);
  const today = EXPECTED_PERFORMANCE_BUDGETS.filter((b) => b.budget.startsWith("rendered-today"));
  assert.equal(today.length, 2);
  for (const budget of today) {
    assert.equal(budget.p50BudgetMs, 2500);
    assert.equal(budget.p95BudgetMs, 5000);
    assert.equal(budget.sampleFloor, RENDERED_SAMPLE_FLOOR);
  }
  // Projects list anchors to the same journey, so it inherits Today's
  // exact rendered budget — no page gets a looser budget than its
  // journey formula allows.
  const projects = PAGE_BUDGETS.find((p) => p.id === "projects");
  assert.deepEqual(
    projects.budgets.map((b) => [b.p50BudgetMs, b.p95BudgetMs, b.sampleFloor]),
    [
      [2500, 5000, 5],
      [2500, 5000, 5],
    ],
  );
});

test("no S094 budget is loosened by this prep (shipped values pinned)", () => {
  const byId = new Map(EXPECTED_PERFORMANCE_BUDGETS.map((b) => [b.budget, b]));
  assert.equal(byId.get("costbook-search-cold").p95BudgetMs, 4000);
  assert.equal(byId.get("costbook-search-warm").p95BudgetMs, 3000);
  assert.equal(byId.get("costbook-search-concurrent").p95BudgetMs, 3000);
  assert.equal(byId.get("journey-today-and-projects").p95BudgetMs, 2000);
  assert.equal(EXPECTED_PERFORMANCE_BUDGETS.length, 12);
  // Proposed page budgets never reuse an existing S094 budget id.
  for (const pageDef of PAGE_BUDGETS) {
    for (const budget of pageDef.budgets) assert.equal(byId.has(budget.budget), false, budget.budget);
  }
});

test("every proposed budget follows the formula and names the owner", () => {
  const ids = new Set();
  for (const pageDef of PAGE_BUDGETS) {
    assert.equal(pageDef.budgets.length, 2, pageDef.id);
    for (const budget of pageDef.budgets) {
      assert.equal(ids.has(budget.budget), false, `duplicate ${budget.budget}`);
      ids.add(budget.budget);
      assert.equal(budget.p95BudgetMs, JOURNEY_P95_MS[pageDef.journeyId] + RENDERED_OVERHEAD_MS);
      assert.equal(budget.p50BudgetMs, budget.p95BudgetMs / 2);
      assert.equal(budget.sampleFloor, RENDERED_SAMPLE_FLOOR);
      assert.equal(budget.regressionOwner, "Billy Showalter (founder)");
      assert.match(budget.failureThreshold, /no_data, never a pass/);
    }
    if (pageDef.staticFanout !== null) {
      assert.equal(pageDef.serverFanoutCap, pageDef.staticFanout + 2, pageDef.id);
    }
    // Proxy caps are measure-first: none invented before a staging run.
    assert.equal(pageDef.proxyRequestCap, null, pageDef.id);
  }
  assert.ok(UNBUDGETED_PAGES.length >= 5);
  for (const entry of UNBUDGETED_PAGES) assert.ok(entry.reason.length > 10, entry.route);
});

test("verdict math fails closed: breach and below-floor no_data", () => {
  const customers = PAGE_BUDGETS.find((p) => p.id === "customers");
  const breach = evaluatePageSamples(customers, "390", Array(5).fill(4501));
  assert.equal(breach.status, "breach");
  const belowFloor = evaluatePageSamples(customers, "390", [1, 1, 1, 1]);
  assert.equal(belowFloor.status, "no_data");
  const pass = evaluatePageSamples(customers, "1440", [900, 1000, 1100, 1200, 1300]);
  assert.equal(pass.status, "pass");
});

test("gate mode fails on breach/missing, report-only mode only names owner drift", () => {
  const verdicts = [];
  for (const pageDef of PAGE_BUDGETS) {
    for (const suffix of ["1440", "390"]) {
      verdicts.push(evaluatePageSamples(pageDef, suffix, Array(5).fill(100)));
    }
  }
  assert.deepEqual(assessPageVerdicts(verdicts, { gate: true }), []);
  const breached = verdicts.map((v) =>
    v.budget === "rendered-dispatch-390" ? { ...v, status: "breach", p95Ms: 9999 } : v,
  );
  assert.equal(assessPageVerdicts(breached, { gate: false }).length, 0);
  const gateProblems = assessPageVerdicts(breached, { gate: true });
  assert.equal(gateProblems.length, 1);
  assert.match(gateProblems[0], /rendered-dispatch-390/);
  // Report-only pages (estimate builder, onboarding) never gate.
  const reportOnlyBreached = verdicts.map((v) =>
    v.budget.startsWith("rendered-estimate-builder") ? { ...v, status: "breach" } : v,
  );
  assert.deepEqual(assessPageVerdicts(reportOnlyBreached, { gate: true }), []);
  assert.ok(assessPageVerdicts([], { gate: true }).length > 0);
});

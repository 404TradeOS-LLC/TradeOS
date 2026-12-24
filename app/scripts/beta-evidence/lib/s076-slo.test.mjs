import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  EXPECTED_SIGNAL_KEYS,
  EXPECTED_SLO_JOURNEYS,
  JOURNEY_PROBES,
  OBSERVABILITY_GAP,
  SLO_OWNER,
  SLO_THRESHOLD_ACTION,
  UNAUTHENTICATED_PROBES,
  assessReadySlo,
} from "./s076-slo.mjs";

function readyPayload() {
  return {
    status: "ready",
    slo: {
      journeys: EXPECTED_SLO_JOURNEYS.map((journey) => ({ ...journey, dependencies: [...journey.dependencies] })),
      dependencies: [
        { dependency: "database", status: "ok", latencyMs: 12.3, owner: SLO_OWNER, thresholdAction: SLO_THRESHOLD_ACTION },
        { dependency: "schema", status: "ok", owner: SLO_OWNER, thresholdAction: SLO_THRESHOLD_ACTION },
      ],
      performanceBudgets: [{ budget: "journey-today-and-projects" }],
    },
  };
}

test("exact deployed registry summary passes every category", () => {
  const result = assessReadySlo(readyPayload(), {
    forbiddenStrings: ["d86d0874-6ba3-4b06-94b6-bd0ae99fe532", "TEST Org", "s076probe-run-1"],
  });
  assert.deepEqual(result, {
    registryProblems: [],
    dependencyProblems: [],
    thresholdProblems: [],
    leakageProblems: [],
  });
});

test("missing slo summary fails closed instead of passing empty", () => {
  const result = assessReadySlo({ status: "ready" });
  assert.equal(result.registryProblems.length, 1);
  assert.match(result.registryProblems[0], /exactly \{ journeys, dependencies, performanceBudgets \}/);
});

test("registry drift, extra keys, and threshold inconsistency are caught separately", () => {
  const drifted = readyPayload();
  drifted.slo.journeys[0].latencyP95BudgetMs = 9999;
  drifted.slo.journeys[1].orgId = "should-not-be-here";
  drifted.slo.journeys[2].errorBudgetRate = 0.5;
  const result = assessReadySlo(drifted);
  assert.ok(result.registryProblems.some((problem) => problem.includes("today-and-projects")));
  assert.ok(result.registryProblems.some((problem) => problem.includes("customers")));
  assert.ok(result.thresholdProblems.some((problem) => problem.includes("estimates")));
});

test("dependency signal shape and status are exact", () => {
  const broken = readyPayload();
  broken.slo.dependencies[0].status = "error";
  broken.slo.dependencies[1].latencyMs = 3;
  const result = assessReadySlo(broken);
  assert.ok(result.dependencyProblems.some((problem) => problem.includes("database")));
  assert.ok(result.dependencyProblems.some((problem) => problem.includes("schema")));
});

test("leakage-negative checks reject ids, emails, URLs, and run-specific values", () => {
  for (const leak of [
    "d86d0874-6ba3-4b06-94b6-bd0ae99fe532",
    "owner@example.com",
    "https://example.com/projects?x=1",
    "s076probe-run-1",
  ]) {
    const payload = readyPayload();
    payload.slo.journeys[0].name = leak;
    const result = assessReadySlo(payload, { forbiddenStrings: ["s076probe-run-1"] });
    assert.ok(result.leakageProblems.length > 0, `leak not caught: ${leak}`);
  }
});

test("every named journey has exactly one authenticated probe route", () => {
  assert.deepEqual(
    JOURNEY_PROBES.map((probe) => probe.journey),
    EXPECTED_SLO_JOURNEYS.map((journey) => journey.journey),
  );
  for (const probe of JOURNEY_PROBES) assert.match(probe.route, /^\/api\/proxy\/[a-z-]+$/);
  for (const probe of UNAUTHENTICATED_PROBES) assert.match(probe.route, /^\/api\/v1\/[a-z-]+$/);
});

test("signal key contract and observability gap are recorded exact", () => {
  assert.deepEqual(EXPECTED_SIGNAL_KEYS, [
    "durationMs",
    "journey",
    "latencyBreached",
    "latencyP95BudgetMs",
    "method",
    "outcome",
    "statusClass",
    "statusCode",
    "timestamp",
  ]);
  assert.equal(OBSERVABILITY_GAP.signalEmission, "not-http-observable");
  assert.equal(OBSERVABILITY_GAP.thresholdEvaluation, "not-http-observable");
  assert.match(OBSERVABILITY_GAP.detail, /slo\.journey_completed/);
  assert.match(OBSERVABILITY_GAP.detail, /evaluateJourney/);
});

// Drift guard: the evidence contract must track the shipped registry in
// app/backend/slo.ts. If a journey/threshold changes there, this test
// fails until the scenario contract is updated in the same change.
test("contract table matches app/backend/slo.ts registry source", () => {
  const sloSource = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../backend/slo.ts"),
    "utf8",
  );
  for (const journey of EXPECTED_SLO_JOURNEYS) {
    assert.ok(sloSource.includes(`id: "${journey.journey}"`), `slo.ts missing journey ${journey.journey}`);
    assert.ok(sloSource.includes(`name: "${journey.name}"`), `slo.ts missing name ${journey.name}`);
    assert.ok(
      sloSource.includes(`availabilityTarget: ${journey.availabilityTarget}`),
      `slo.ts missing availabilityTarget ${journey.availabilityTarget}`,
    );
    assert.ok(
      sloSource.includes(`latencyP95BudgetMs: ${journey.latencyP95BudgetMs.toLocaleString("en-US").replace(",", "_")}`) ||
        sloSource.includes(`latencyP95BudgetMs: ${journey.latencyP95BudgetMs}`),
      `slo.ts missing latencyP95BudgetMs ${journey.latencyP95BudgetMs}`,
    );
  }
  assert.ok(sloSource.includes(`const OWNER = "${SLO_OWNER}"`));
  for (const key of EXPECTED_SIGNAL_KEYS) {
    assert.ok(sloSource.includes(key), `slo.ts missing signal key ${key}`);
  }
});

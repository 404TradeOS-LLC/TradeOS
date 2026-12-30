import assert from "node:assert/strict";
import test from "node:test";

import {
  CHECKS,
  DISPATCHER_GAP,
  ROLE_MATRIX,
  assessReport,
  credentialScanClean,
  expectedCells,
} from "./s098-multi-role.mjs";
import { VIEWPORTS } from "./evidence-artifacts.mjs";

test("matrix covers owner/admin/dispatcher/technician/customer at supported viewports", () => {
  assert.deepEqual(
    ROLE_MATRIX.map((entry) => entry.role),
    ["owner", "admin", "dispatcher", "technician", "customer"],
  );
  const widths = new Set(VIEWPORTS.map((viewport) => viewport.name));
  for (const cell of expectedCells()) assert.ok(widths.has(cell.viewport), cell.key);
  assert.equal(expectedCells().length, 10);
});

function passCell(cell) {
  return {
    ...cell,
    status: "pass",
    businessAssertion: true,
    responsive: true,
    consoleFailures: [],
    networkFailures: [],
    screenshot: `beta-${cell.viewport}-09x-s098-${cell.role}.png`,
  };
}

function report({ dispatcherGap = true } = {}) {
  const cells = expectedCells().map((cell) =>
    dispatcherGap && cell.role === "dispatcher"
      ? { ...cell, status: "not-exercised" }
      : passCell(cell),
  );
  return {
    scenario: "s098",
    runId: "run-1",
    result: "PASS",
    checks: Object.fromEntries(CHECKS.map((check) => [check, true])),
    cells,
    gaps: dispatcherGap ? [{ ...DISPATCHER_GAP }] : [],
  };
}

test("correlated report with exact dispatcher gap passes", () => {
  assert.deepEqual(assessReport(report()), []);
});

test("fully exercised dispatcher leg passes with no gap", () => {
  assert.deepEqual(assessReport(report({ dispatcherGap: false })), []);
});

test("missing, duplicate, or unexpected cells fail", () => {
  const missing = report();
  missing.cells = missing.cells.slice(1);
  assert.match(assessReport(missing).join(" "), /missing cell owner@1440/);
  const duplicate = report();
  duplicate.cells.push({ ...duplicate.cells[0] });
  assert.match(assessReport(duplicate).join(" "), /duplicate cell owner@1440/);
  const unexpected = report();
  unexpected.cells.push({ role: "owner", viewport: "390", surface: "dashboard", status: "pass" });
  assert.match(assessReport(unexpected).join(" "), /unexpected cell owner@390/);
});

test("pass cells require business, responsive, console/network, screenshot", () => {
  const broken = report();
  broken.cells[0] = {
    ...broken.cells[0],
    businessAssertion: false,
    responsive: false,
    consoleFailures: ["boom"],
    networkFailures: ["GET /api 500"],
    screenshot: null,
  };
  const problems = assessReport(broken).join(" ");
  assert.match(problems, /no business assertion/);
  assert.match(problems, /no responsive check/);
  assert.match(problems, /console failures not empty/);
  assert.match(problems, /network failures not empty/);
  assert.match(problems, /no screenshot/);
});

test("only dispatcher cells may gap, and only with the exact record", () => {
  const wrongRole = report({ dispatcherGap: false });
  wrongRole.cells[0] = { ...wrongRole.cells[0], status: "not-exercised" };
  assert.match(assessReport(wrongRole).join(" "), /only dispatcher cells may gap/);
  const softened = report();
  softened.gaps = [{ ...DISPATCHER_GAP, detail: "dispatcher skipped" }];
  assert.match(assessReport(softened).join(" "), /dispatcher gap was not recorded exact/);
  const exercisedWithGap = report({ dispatcherGap: false });
  exercisedWithGap.gaps = [{ ...DISPATCHER_GAP }];
  assert.match(assessReport(exercisedWithGap).join(" "), /gap recorded for an exercised/);
});

test("credential scan rejects token shapes in the report", () => {
  assert.equal(credentialScanClean('{"note":"synthetic only"}'), true);
  assert.equal(credentialScanClean("ghp_1234567890abcdefghijklmnopqrstuv"), false);
  assert.equal(credentialScanClean("postgres://user:hunter2@db.example.invalid/app"), false);
  const leaked = report();
  leaked.note = "token=abc123";
  assert.match(assessReport(leaked).join(" "), /credential-shaped/);
});

test("checks and result are enforced", () => {
  const broken = report();
  broken.checks.tenantDenialProven = false;
  broken.result = "FAIL";
  const problems = assessReport(broken).join(" ");
  assert.match(problems, /check "tenantDenialProven" did not pass/);
  assert.match(problems, /result "FAIL" != PASS/);
});

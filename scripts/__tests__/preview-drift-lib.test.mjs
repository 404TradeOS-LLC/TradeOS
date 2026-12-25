import assert from "node:assert/strict";
import test from "node:test";

import { classifyReadyProbe, summarizeProbes } from "../preview-drift-lib.mjs";

const REF = "qfbgdkbamfaasmtjfyru";
const readyBody = JSON.stringify({
  status: "ready",
  checks: { database: { projectRef: REF } },
});
// Exact body shape observed in issue #1610 during the serving pause.
const pausedBody =
  "Payment required\n\nDEPLOYMENT_DISABLED\n\niad1::vl2pv-1798148674032-19a709c5820b\n";

test("ready deployment reporting the expected ref is ok", () => {
  const result = classifyReadyProbe({ httpCode: "200", body: readyBody, expectedRef: REF });
  assert.equal(result.verdict, "ok");
  assert.equal(result.observed, REF);
});

test("402 DEPLOYMENT_DISABLED is paused, not drift (#1610)", () => {
  const result = classifyReadyProbe({ httpCode: "402", body: pausedBody, expectedRef: REF });
  assert.equal(result.verdict, "paused");
});

test("402 without the DEPLOYMENT_DISABLED marker stays drift (fail closed)", () => {
  const result = classifyReadyProbe({
    httpCode: "402",
    body: "Payment required",
    expectedRef: REF,
  });
  assert.equal(result.verdict, "drift");
});

test("wrong projectRef is drift", () => {
  const body = JSON.stringify({
    status: "ready",
    checks: { database: { projectRef: "someotherprojectref" } },
  });
  assert.equal(
    classifyReadyProbe({ httpCode: "200", body, expectedRef: REF }).verdict,
    "drift",
  );
});

test("not_ready, unparseable, and failed fetches are drift", () => {
  const notReady = JSON.stringify({
    status: "not_ready",
    checks: { database: { projectRef: REF } },
  });
  assert.equal(
    classifyReadyProbe({ httpCode: "503", body: notReady, expectedRef: REF }).verdict,
    "drift",
  );
  assert.equal(
    classifyReadyProbe({ httpCode: "200", body: "<html>nope</html>", expectedRef: REF })
      .verdict,
    "drift",
  );
  assert.equal(
    classifyReadyProbe({ httpCode: "000", body: "", expectedRef: REF }).verdict,
    "drift",
  );
});

test("summary: all-paused is inconclusive, any drift wins", () => {
  const paused = { verdict: "paused" };
  const ok = { verdict: "ok" };
  const drift = { verdict: "drift" };
  assert.deepEqual(summarizeProbes([paused, paused]), {
    ok: 0,
    driftCount: 0,
    paused: 2,
    drift: false,
    inconclusive: true,
  });
  assert.equal(summarizeProbes([ok, paused]).drift, false);
  assert.equal(summarizeProbes([ok, paused]).inconclusive, true);
  assert.equal(summarizeProbes([paused, drift]).drift, true);
  assert.equal(summarizeProbes([ok, ok]).inconclusive, false);
});

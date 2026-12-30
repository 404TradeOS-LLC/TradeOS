import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  FLAKY_OWNERS,
  REQUIRED_JOBS,
  assessManifest,
  buildManifest,
  redactLog,
  validateWorkflow,
} from "../s096-regression.mjs";

// S096: nightly regression must retain redacted diagnostics, bound
// hung jobs, cover repository/integration/RLS/migration/browser/web
// evidence, support an RC trigger, and never let a stale artifact
// pass for a fresh run.
const workflow = await readFile(
  new URL("../../.github/workflows/nightly-full-regression.yml", import.meta.url),
  "utf8",
);

test("nightly workflow satisfies the S096 contract", () => {
  assert.deepEqual(validateWorkflow(workflow), []);
});

test("nightly regression is read-only with bounded jobs", () => {
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(workflow, /secrets\./);
  const timeouts = [...workflow.matchAll(/timeout-minutes: (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(timeouts, [5, 30, 60, 20, 20, 30]);
});

test("each evidence job retains run-scoped redacted diagnostics for 14 days", () => {
  for (const job of REQUIRED_JOBS.filter((name) => name !== "identity")) {
    assert.match(
      workflow,
      new RegExp(`name: nightly-${job}-\\$\\{\\{ github\\.run_id \\}\\}-\\$\\{\\{ github\\.run_attempt \\}\\}`),
      job,
    );
    assert.match(workflow, new RegExp(`nightly-logs/${job}\\.redacted\\.log`), job);
    assert.match(workflow, new RegExp(`nightly-logs/${job}\\.manifest\\.json`), job);
    assert.ok(FLAKY_OWNERS[job], `flaky owner for ${job}`);
  }
  assert.equal([...workflow.matchAll(/retention-days: 14/g)].length, 5);
  assert.equal([...workflow.matchAll(/set -o pipefail/g)].length, 5);
  // Raw logs are never uploaded.
  assert.doesNotMatch(workflow, /path: nightly-logs\/[a-z-]+\.log$/m);
});

test("RC trigger fails closed on missing or stale expected_sha", () => {
  assert.match(workflow, /trigger_reason:/);
  assert.match(workflow, /release-candidate/);
  assert.match(workflow, /release-candidate trigger requires expected_sha/);
  assert.match(workflow, /stale candidate: expected_sha does not match/);
});

test("redactLog strips credential shapes but keeps diagnostics readable", () => {
  const raw = [
    "FAIL app/tests/example.test.ts",
    "DATABASE_URL=postgres://user:hunter2@db.example.invalid:5432/app",
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
    "password: hunter2 token=abc123 api_key: xyz789",
    "ghp_1234567890abcdefghijklmnopqrstuv",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart",
    "contact operator@example.com for details",
    "expected 710507 cents, received 710500",
  ].join("\n");
  const redacted = redactLog(raw);
  assert.doesNotMatch(redacted, /hunter2|abcdefghijklmnopqrstuvwxyz|abc123|xyz789/);
  assert.doesNotMatch(redacted, /ghp_|eyJhbGci|operator@example\.com/);
  assert.match(redacted, /FAIL app\/tests\/example\.test\.ts/);
  assert.match(redacted, /expected 710507 cents, received 710500/);
});

const SHA = "a".repeat(40);
function manifest(overrides = {}) {
  return buildManifest({
    job: "app-unit",
    conclusion: "success",
    sha: SHA,
    runId: "123",
    runAttempt: "1",
    trigger: "nightly",
    startedAt: "2026-12-30T15:00:00.000Z",
    ...overrides,
  });
}

test("fresh manifest passes; stale sha/run/attempt cannot pass", () => {
  assert.deepEqual(assessManifest(manifest(), { sha: SHA, runId: "123", runAttempt: "1" }), []);
  assert.match(assessManifest(manifest(), { sha: "b".repeat(40) }).join(" "), /stale artifact: sha/);
  assert.match(assessManifest(manifest(), { runId: "124" }).join(" "), /stale artifact: runId/);
  assert.match(assessManifest(manifest(), { runAttempt: "2" }).join(" "), /stale artifact: runAttempt/);
});

test("manifest requires explicit flaky owner and no production mutation", () => {
  assert.ok(manifest().flakyOwner);
  assert.equal(manifest().productionMutation, false);
  const tampered = { ...manifest(), flakyOwner: null, productionMutation: true };
  const problems = assessManifest(tampered).join(" ");
  assert.match(problems, /flakyOwner missing/);
  assert.match(problems, /productionMutation must be exactly false/);
  assert.match(assessManifest(manifest({ job: "nope" })).join(" "), /not a required S096 job/);
  assert.match(assessManifest(manifest({ trigger: "whenever" })).join(" "), /trigger .* unknown/);
});

test("validateWorkflow catches dropped jobs, secrets, and raw uploads", () => {
  assert.match(validateWorkflow(workflow.replace("  browser:", "  browse:")).join(" "), /job browser/);
  assert.match(validateWorkflow(`${workflow}\n# secrets.FOO\n`).join(" "), /no secrets/);
  assert.match(
    validateWorkflow(workflow.replace("            nightly-logs/web.redacted.log", "            nightly-logs/web.log")).join(" "),
    /not redacted\/manifest/,
  );
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// S096: nightly regression must retain diagnostics, bound hung jobs,
// and never let a stale artifact pass for a fresh run.
const workflow = await readFile(
  new URL("../../.github/workflows/nightly-full-regression.yml", import.meta.url),
  "utf8",
);

test("nightly regression is read-only with bounded jobs", () => {
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(workflow, /secrets\./);
  const timeouts = [...workflow.matchAll(/timeout-minutes: (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(timeouts, [30, 60, 30]);
});

test("each nightly job retains a run-scoped log artifact for 14 days", () => {
  for (const job of ["app-unit", "app-integration", "web"]) {
    assert.match(
      workflow,
      new RegExp(`name: nightly-${job}-\\$\\{\\{ github\\.run_id \\}\\}-\\$\\{\\{ github\\.run_attempt \\}\\}`),
      job,
    );
    assert.match(workflow, new RegExp(`tee \\.\\./nightly-logs/${job}\\.log`), job);
  }
  assert.equal([...workflow.matchAll(/retention-days: 14/g)].length, 3);
  assert.equal([...workflow.matchAll(/set -o pipefail/g)].length, 3);
  // Exact head recorded per job so evidence correlates to a SHA.
  assert.equal([...workflow.matchAll(/github\.sha/g)].length, 3);
});

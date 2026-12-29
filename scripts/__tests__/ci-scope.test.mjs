import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { classifyChangedPaths } from "../ci-scope.mjs";

test("app and web paths classify to their own suites", () => {
  assert.deepEqual(classifyChangedPaths(["app/backend/slo.ts"]), {
    app: true, web: false, scripts: false, unclassified: [],
  });
  assert.deepEqual(classifyChangedPaths(["web/src/app/globals.css"]), {
    app: false, web: true, scripts: false, unclassified: [],
  });
  assert.equal(classifyChangedPaths(["tests/components/x.spec.ts"]).web, true);
});

test("scripts and forge paths run the root pr:test suite, not nothing", () => {
  for (const path of ["scripts/ci-scope.mjs", "forge-worker/test/api.test.js", "tests/playwright/target.test.mjs"]) {
    const result = classifyChangedPaths([path]);
    assert.equal(result.scripts, true, path);
    assert.deepEqual(result.unclassified, [], path);
  }
});

test("unclassified paths fail closed into every suite", () => {
  const result = classifyChangedPaths(["data/seed.json"]);
  assert.deepEqual(result, {
    app: true, web: true, scripts: true, unclassified: ["data/seed.json"],
  });
});

test("docs-only changes are the one recognized no-suite surface", () => {
  assert.deepEqual(classifyChangedPaths(["docs/CURRENT_STATE.md", "README.md"]), {
    app: false, web: false, scripts: false, unclassified: [],
  });
});

test("empty diff fails closed instead of passing vacuously", () => {
  const result = classifyChangedPaths([]);
  assert.equal(result.app && result.web && result.scripts, true);
});

test("shared root files run every suite", () => {
  for (const path of ["package.json", ".nvmrc", ".github/workflows/verify-repository.yml"]) {
    const result = classifyChangedPaths([path]);
    assert.equal(result.app && result.web && result.scripts, true, path);
  }
});

test("every workflow pins Node 24, matching engines and .nvmrc", () => {
  const workflowDir = new URL("../../.github/workflows/", import.meta.url);
  let pins = 0;
  for (const file of readdirSync(workflowDir)) {
    if (!file.endsWith(".yml")) continue;
    const text = readFileSync(new URL(file, workflowDir), "utf8");
    for (const match of text.matchAll(/node-version:\s*['"]?([^'"\s]+)['"]?/g)) {
      pins += 1;
      assert.equal(match[1], "24", `${file} pins Node ${match[1]}, engines require 24.x`);
    }
  }
  assert.ok(pins > 0, "expected at least one node-version pin");
  const nvmrc = readFileSync(new URL("../../.nvmrc", import.meta.url), "utf8").trim();
  assert.equal(nvmrc, "24");
  for (const pkg of ["package.json", "app/package.json", "web/package.json"]) {
    const parsed = JSON.parse(readFileSync(new URL(`../../${pkg}`, import.meta.url), "utf8"));
    assert.equal(parsed.engines?.node, "24.x", pkg);
  }
});

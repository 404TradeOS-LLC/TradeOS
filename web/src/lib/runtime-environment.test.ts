import assert from "node:assert/strict";
import test from "node:test";
import { resolveDisplayEnvironment } from "./runtime-environment.ts";

// Regression: on the staging host NODE_ENV is "production" (as on every
// Vercel deployment), so the old NODE_ENV-only label read "Production".
// VERCEL_ENV=preview off the staging branch is the staging signal.
test("staging preview deployment off the staging branch reads Staging, not Production", () => {
  assert.equal(
    resolveDisplayEnvironment({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "staging",
    }),
    "Staging",
  );
});

test("production deployment reads Production", () => {
  assert.equal(
    resolveDisplayEnvironment({ NODE_ENV: "production", VERCEL_ENV: "production" }),
    "Production",
  );
});

test("preview deployments off other branches read Preview", () => {
  for (const ref of ["main", "feature/example", undefined]) {
    assert.equal(
      resolveDisplayEnvironment({ NODE_ENV: "production", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: ref }),
      "Preview",
    );
  }
});

test("staging branch retargeted at production does not read Staging", () => {
  assert.equal(
    resolveDisplayEnvironment({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "staging",
      VERCEL_TARGET_ENV: "production",
    }),
    "Preview",
  );
});

test("development deployment reads Development", () => {
  assert.equal(
    resolveDisplayEnvironment({ NODE_ENV: "development", VERCEL_ENV: "development" }),
    "Development",
  );
});

test("outside Vercel the label falls back to NODE_ENV", () => {
  assert.equal(resolveDisplayEnvironment({ NODE_ENV: "production" }), "Production");
  assert.equal(resolveDisplayEnvironment({ NODE_ENV: "development" }), "Development");
  assert.equal(resolveDisplayEnvironment({}), "Development");
});

test("unrecognized Vercel values fall back instead of claiming an environment", () => {
  assert.equal(
    resolveDisplayEnvironment({ NODE_ENV: "production", VERCEL_ENV: "staging" }),
    "Production",
  );
  assert.equal(
    resolveDisplayEnvironment({ NODE_ENV: "development", VERCEL_ENV: "Preview" }),
    "Development",
  );
});

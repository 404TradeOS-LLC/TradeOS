import assert from "node:assert/strict";
import test from "node:test";
import { checkPackagePins, findViolations, runCheck } from "../prisma-pin-check.mjs";

test("guard passes on the pinned repository", () => {
  assert.deepEqual(runCheck(process.cwd()), []);
});

test("guard fails on a deliberately unpinned invocation", () => {
  const violations = findViolations("x.yml", "run: npx prisma migrate deploy");
  assert.equal(violations.length, 1);
  assert.match(violations[0], /unpinned/);
});

test("guard accepts local-only and major-pinned forms", () => {
  assert.deepEqual(findViolations("x.yml", "run: npx --no-install prisma validate"), []);
  assert.deepEqual(findViolations("x.md", "npx prisma@7 migrate status"), []);
});

test("guard fails on a wrong-major pin", () => {
  assert.equal(findViolations("x.md", "npx prisma@8 generate").length, 1);
});

test("package pins must stay on major 7 together", () => {
  const ok = { dependencies: { "@prisma/client": "^7.10.1", "@prisma/adapter-pg": "^7.10.1" }, devDependencies: { prisma: "^7.10.1" } };
  assert.deepEqual(checkPackagePins(ok), []);
  const bad = { dependencies: { "@prisma/client": "^7.10.1", "@prisma/adapter-pg": "^7.10.1" }, devDependencies: { prisma: "^8.0.1" } };
  assert.equal(checkPackagePins(bad).length, 1);
});

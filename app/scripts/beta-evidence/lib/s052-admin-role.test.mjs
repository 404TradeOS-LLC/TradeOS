import assert from "node:assert/strict";
import test from "node:test";
import { isAcceptedS052AdminRole } from "./s052-admin-role.mjs";

test("S052 admin role gate accepts owner (Billy Dec 18, 2026)", () => {
  assert.equal(isAcceptedS052AdminRole("owner"), true);
});

test("S052 admin role gate accepts admin", () => {
  assert.equal(isAcceptedS052AdminRole("admin"), true);
});

test("S052 admin role gate refuses member and every non-privileged role", () => {
  for (const role of ["member", "technician", "inactive", "disabled", "foreign", "", undefined, null]) {
    assert.equal(isAcceptedS052AdminRole(role), false, `role=${String(role)} must refuse`);
  }
});

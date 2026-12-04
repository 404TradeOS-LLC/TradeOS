import assert from "node:assert/strict";
import test from "node:test";
import { candidateSha, migrationHash, migrationName, validateEvidence, validateRequest } from "../staging-crew-gps-migration.mjs";

const inventory = { baseline: "baseline-checksum", [migrationName]: migrationHash };
const baseline = { name: "baseline", checksum: inventory.baseline, finished: true, rolledBack: false };
const gps = { name: migrationName, checksum: migrationHash, finished: true, rolledBack: false };
const evidence = {
  ledger: [baseline], location: null, shiftsForced: true, appRolePresent: true, serviceBypassesRls: true,
};
const location = {
  rls: true, forced: true, exposed: false, serviceAccess: true, openShiftGuard: true, closeShiftCleanup: true,
};

test("allows preflight from trusted main for the exact reviewed PR head", () => {
  const request = { sourceSha: candidateSha, currentHead: candidateSha, mode: "preflight", ref: "refs/heads/main" };
  assert.doesNotThrow(() => validateRequest(request));
  assert.throws(() => validateRequest({ ...request, ref: "refs/heads/staging" }), /main/);
  assert.throws(() => validateRequest({ ...request, sourceSha: "a".repeat(40) }), /head/);
  assert.throws(() => validateRequest({ ...request, currentHead: "a".repeat(40) }), /head/);
});

test("requires both the protected exact SHA and typed confirmation to apply", () => {
  const request = { sourceSha: candidateSha, currentHead: candidateSha, mode: "apply", ref: "refs/heads/main",
    approvedSha: candidateSha, confirmation: "APPLY_STAGING_CREW_GPS" };
  assert.doesNotThrow(() => validateRequest(request));
  assert.throws(() => validateRequest({ ...request, approvedSha: "" }), /approved/);
  assert.throws(() => validateRequest({ ...request, confirmation: "" }), /confirmation/);
});

test("admits a clean GPS-only candidate and an already-applied matching migration", () => {
  assert.deepEqual(validateEvidence(inventory, evidence), { targetApplied: false, completed: 1, missing: [migrationName] });
  assert.deepEqual(validateEvidence(inventory, { ...evidence, ledger: [baseline, gps], location }, true),
    { targetApplied: true, completed: 2, missing: [] });
});

test("blocks unrelated, unfinished, drifted or duplicate ledger entries", () => {
  assert.throws(() => validateEvidence({ ...inventory, unrelated: "pending" }, evidence), /pending/);
  for (const ledger of [[{ ...baseline, finished: false }], [{ ...baseline, checksum: "drift" }], [baseline, baseline]]) {
    assert.throws(() => validateEvidence(inventory, { ...evidence, ledger }), /migration/);
  }
});

test("blocks partial schema, wrong role posture, role exposure, or missing shift triggers", () => {
  assert.throws(() => validateEvidence(inventory, { ...evidence, location }), /untracked/);
  assert.throws(() => validateEvidence(inventory, evidence, true), /missing/);
  assert.throws(() => validateEvidence(inventory, { ...evidence, shiftsForced: false }), /roles/);
  for (const drift of [{ exposed: true }, { forced: false }, { closeShiftCleanup: false }, { serviceAccess: false }]) {
    assert.throws(() => validateEvidence(inventory, { ...evidence, ledger: [baseline, gps], location: { ...location, ...drift } }), /verification/);
  }
});

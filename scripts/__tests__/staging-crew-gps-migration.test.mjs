import assert from "node:assert/strict";
import test from "node:test";
import { evidenceSql, migrationHash, migrationName, sanitizeStderr, validateEvidence, validateRequest } from "../staging-crew-gps-migration.mjs";

const candidateSha = "a".repeat(40);
const inventory = { baseline: "baseline-checksum", [migrationName]: migrationHash };
const baseline = { name: "baseline", checksum: inventory.baseline, finished: true, rolledBack: false };
const gps = { name: migrationName, checksum: migrationHash, finished: true, rolledBack: false };
const evidence = {
  ledger: [baseline], location: null, stopFence: null, stopRpc: null, shiftsForced: true, appRolePresent: true, serviceBypassesRls: true,
};
const location = {
  rls: true, forced: true, exposed: false, serviceAccess: true, openShiftGuard: true, closeShiftCleanup: true,
};

test("allows preflight from trusted main for the exact reviewed PR head", () => {
  const request = { sourceSha: candidateSha, currentHead: candidateSha, mode: "preflight", ref: "refs/heads/main" };
  assert.doesNotThrow(() => validateRequest(request));
  assert.throws(() => validateRequest({ ...request, ref: "refs/heads/staging" }), /main/);
  assert.throws(() => validateRequest({ ...request, sourceSha: "b".repeat(40) }), /head/);
  assert.throws(() => validateRequest({ ...request, currentHead: "b".repeat(40) }), /head/);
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
  assert.deepEqual(validateEvidence(inventory, { ...evidence, ledger: [baseline, gps], stopFence: { private: true }, stopRpc: { restricted: true }, location }, true),
    { targetApplied: true, completed: 2, missing: [] });
});

test("blocks unrelated, unfinished, drifted or duplicate ledger entries", () => {
  assert.throws(() => validateEvidence({ ...inventory, unrelated: "pending" }, evidence), /pending/);
  for (const ledger of [[{ ...baseline, finished: false }], [{ ...baseline, checksum: "drift" }], [baseline, baseline]]) {
    assert.throws(() => validateEvidence(inventory, { ...evidence, ledger }), /migration/);
  }
});

test("treats a rolled-back target row as not applied", () => {
  const rolledBack = { ...gps, rolledBack: true };
  assert.deepEqual(validateEvidence(inventory, { ...evidence, ledger: [baseline, rolledBack] }),
    { targetApplied: false, completed: 1, missing: [migrationName] });
  assert.throws(() => validateEvidence(inventory, { ...evidence, ledger: [baseline, rolledBack], location }), /untracked/);
});

test("fails closed when the Team & Time shift table is missing", () => {
  assert.throws(() => validateEvidence(inventory, { ...evidence, shiftsForced: null }), /roles/);
});

test("defaults the staging app role to tradeos_app when the variable is unset", () => {
  for (const value of [undefined, ""]) {
    assert.match(evidenceSql(value), /rolname='tradeos_app'/);
  }
  assert.match(evidenceSql("custom_role"), /rolname='custom_role'/);
  assert.throws(() => evidenceSql("bad-role!"), /Invalid staging app role/);
});

test("sanitizes command stderr without leaking credentials or workflow markers", () => {
  const url = "postgres://user:s3cret-pw@host:5432/db";
  const env = { STAGING_DATABASE_ADMIN_URL: url, PGPASSWORD: "s3cret-pw" };
  const dirty = `::error:: boom\n##[group] ${url} s3cret-pw ${"x".repeat(600)}`;
  const clean = sanitizeStderr(dirty, env);
  assert.doesNotMatch(clean, /s3cret-pw|postgres:\/\/user/);
  assert.doesNotMatch(clean, /::error|##\[/);
  assert.doesNotMatch(clean, /\n|\r/);
  assert.match(clean, /\[redacted\]/);
  assert.ok(clean.length <= 500);
});

test("blocks partial schema, wrong role posture, role exposure, or missing shift triggers", () => {
  assert.throws(() => validateEvidence(inventory, { ...evidence, location }), /untracked/);
  assert.throws(() => validateEvidence(inventory, evidence, true), /missing/);
  assert.throws(() => validateEvidence(inventory, { ...evidence, shiftsForced: false }), /roles/);
  for (const drift of [{ exposed: true }, { forced: false }, { closeShiftCleanup: false }, { serviceAccess: false }]) {
    assert.throws(() => validateEvidence(inventory, { ...evidence, ledger: [baseline, gps], stopFence: { private: true }, stopRpc: { restricted: true }, location: { ...location, ...drift } }), /verification/);
  }
});


test("requires the private Stop fence and restricted RPC after apply", () => {
  const applied = { ...evidence, ledger: [baseline, gps], location, stopFence: { private: true }, stopRpc: { restricted: true } };
  assert.throws(() => validateEvidence(inventory, { ...applied, stopFence: { private: false } }), /verification/);
  assert.throws(() => validateEvidence(inventory, { ...applied, stopRpc: { restricted: false } }), /verification/);
  assert.throws(() => validateEvidence(inventory, { ...evidence, stopFence: { private: true } }), /untracked/);
});

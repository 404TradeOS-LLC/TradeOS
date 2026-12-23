import assert from "node:assert/strict";
import test from "node:test";
import {
  activePolicy,
  assessAudit,
  assessGapRecords,
  assessPolicy,
  assessSuggestionResponse,
  assessVersions,
  auditActionsFor,
  fingerprintsEqual,
  gapRecord,
  policyValuesEqual,
  pricingFingerprint,
  snapshotMatchesPolicy,
} from "./s081-pricing-policy.mjs";

const ORG = "11111111-1111-4111-8111-111111111111";
const policyA = {
  id: "22222222-2222-4222-8222-222222222222",
  orgId: ORG,
  version: 3,
  status: "active",
  mode: "markup",
  markupPct: 21.5,
  targetMarginPct: null,
  overheadPct: 8.25,
  effectiveFrom: "2026-12-23T00:00:00.000Z",
  supersedesId: null,
  rollbackOfId: null,
  createdByUserId: "33333333-3333-4333-8333-333333333333",
  activatedAt: "2026-12-23T01:00:00.000Z",
  supersededAt: null,
  createdAt: "2026-12-23T00:30:00.000Z",
  updatedAt: "2026-12-23T01:00:00.000Z",
};
const policyB = {
  ...policyA,
  id: "44444444-4444-4444-8444-444444444444",
  version: 4,
  status: "draft",
  mode: "targetMargin",
  markupPct: null,
  targetMarginPct: 33.5,
  overheadPct: 9.75,
  supersedesId: policyA.id,
  activatedAt: null,
};

test("exact PolicyDTO passes; drifted shapes fail", () => {
  assert.deepEqual(assessPolicy(policyA, { orgId: ORG }), []);
  assert.ok(assessPolicy({ ...policyA, extra: 1 }).length > 0);
  assert.ok(assessPolicy({ ...policyA, orgId: policyB.id }, { orgId: ORG }).length > 0);
  assert.ok(assessPolicy({ ...policyA, markupPct: null }).length > 0);
  assert.ok(assessPolicy({ ...policyB, targetMarginPct: 100 }).length > 0);
  assert.ok(assessPolicy({ ...policyA, status: "archived" }).length > 0);
});

test("versions enforce uniqueness and the one-active invariant", () => {
  assert.deepEqual(assessVersions([policyA, policyB], { orgId: ORG, requireActive: true }), []);
  assert.equal(activePolicy([policyB, policyA]).id, policyA.id);
  const twoActive = assessVersions([policyA, { ...policyB, status: "active" }], { requireActive: true });
  assert.ok(twoActive.some((problem) => problem.includes("one-active")));
  assert.ok(assessVersions([{ ...policyA, version: 4 }, policyB]).some((p) => p.includes("unique")));
  assert.ok(assessVersions([policyB], { requireActive: true }).length > 0);
});

test("suggestion response: policy, legacy, and none sources", () => {
  assert.deepEqual(assessSuggestionResponse({
    source: "policy",
    policy: policyA,
    legacyDefaultMarkupPercent: 15,
    suggestion: {
      mode: "markup", markupPct: 21.5, targetMarginPct: null, overheadPct: 8.25,
      policyId: policyA.id, policyVersion: 3,
    },
  }, { orgId: ORG }), []);
  assert.ok(assessSuggestionResponse({
    source: "policy", policy: policyA, legacyDefaultMarkupPercent: 15,
    suggestion: {
      mode: "markup", markupPct: 99, targetMarginPct: null, overheadPct: 8.25,
      policyId: policyA.id, policyVersion: 3,
    },
  }).length > 0);
  assert.deepEqual(assessSuggestionResponse({
    source: "legacy", policy: null, legacyDefaultMarkupPercent: 15, suggestion: null,
  }), []);
  assert.deepEqual(assessSuggestionResponse({
    source: "none", policy: null, legacyDefaultMarkupPercent: null, suggestion: null,
  }), []);
  assert.ok(assessSuggestionResponse({
    source: "legacy", policy: null, legacyDefaultMarkupPercent: null, suggestion: null,
  }).length > 0);
});

test("audit shape and per-run action coverage", () => {
  const row = (action, toPolicyId, fromPolicyId = null) => ({
    id: "55555555-5555-4555-8555-555555555555",
    action,
    actorUserId: policyA.createdByUserId,
    actorRole: "owner",
    fromPolicyId,
    toPolicyId,
    fromVersion: fromPolicyId ? 3 : null,
    toVersion: 4,
    values: {
      mode: "markup", markupPct: 21.5, targetMarginPct: null,
      overheadPct: 8.25, effectiveFrom: policyA.effectiveFrom,
    },
    createdAt: "2026-12-23T02:00:00.000Z",
  });
  const audit = [
    row("create", policyA.id),
    row("activate", policyA.id),
    row("supersede", policyB.id, policyA.id),
    row("rollback", policyB.id, policyA.id),
    row("create", "66666666-6666-4666-8666-666666666666"),
  ];
  assert.deepEqual(assessAudit(audit), []);
  assert.deepEqual(
    auditActionsFor(audit, [policyA.id, policyB.id]),
    ["activate", "create", "rollback", "supersede"],
  );
  assert.ok(assessAudit([{ ...audit[0], action: "delete" }]).length > 0);
  assert.ok(assessAudit([{ ...audit[0], values: { mode: "markup" } }]).length > 0);
});

test("estimate fingerprint and applied snapshot matching", () => {
  const estimate = {
    status: "draft", overheadPct: 8.25, profitPct: 21.5, targetMarginPct: null,
    taxPct: 0, subtotalCost: 1000, preTaxTotalPrice: 1315.13, taxAmount: 0,
    totalPrice: 1315.13,
    appliedPricingPolicyId: policyA.id, appliedPricingPolicyVersion: 3,
    appliedPricingMode: "markup", appliedMarkupPct: 21.5,
    appliedTargetMarginPct: null, appliedOverheadPct: 8.25,
    appliedPricingPolicyAt: "2026-12-23T03:00:00.000Z",
    unrelated: "ignored",
  };
  assert.equal(snapshotMatchesPolicy(estimate, policyA), true);
  assert.equal(snapshotMatchesPolicy({ ...estimate, appliedMarkupPct: 22 }, policyA), false);
  assert.equal(snapshotMatchesPolicy({ ...estimate, appliedPricingPolicyAt: null }, policyA), false);
  const before = pricingFingerprint(estimate);
  assert.equal(fingerprintsEqual(before, pricingFingerprint({ ...estimate, unrelated: "changed" })), true);
  assert.equal(fingerprintsEqual(before, pricingFingerprint({ ...estimate, totalPrice: 1 })), false);
  assert.equal(fingerprintsEqual(before, pricingFingerprint({ ...estimate, profitPct: 30 })), false);
});

test("rollback values equality ignores identity and version", () => {
  const rolledBack = {
    ...policyA, id: policyB.id, version: 9, rollbackOfId: policyA.id, supersedesId: policyB.id,
  };
  assert.equal(policyValuesEqual(rolledBack, policyA), true);
  assert.equal(policyValuesEqual(policyB, policyA), false);
});

test("gap records are exact and leg-consistent", () => {
  const legs = { legacySuggestionSwitch: false, finalizedEstimateUnchanged: true, priorSuggestionRestored: false };
  const gaps = [
    gapRecord("legacy-suggestion-switch-not-observable"),
    gapRecord("prior-suggestion-not-restorable"),
  ];
  assert.deepEqual(assessGapRecords(gaps, legs), []);
  assert.ok(assessGapRecords(gaps, { ...legs, legacySuggestionSwitch: true }).length > 0);
  assert.ok(assessGapRecords([gaps[0]], legs).length > 0);
  assert.ok(assessGapRecords([{ ...gaps[0], detail: "softened" }, gaps[1]], legs).length > 0);
  assert.throws(() => gapRecord("nope"), /unknown S081 gap code/);
});

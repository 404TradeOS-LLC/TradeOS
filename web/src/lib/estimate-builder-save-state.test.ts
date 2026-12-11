import assert from "node:assert/strict";
import test from "node:test";
import {
  applyChecklistAttestation,
  applyChecklistValue,
  lineIntentFingerprint,
  mergeChecklistFieldsWrittenSince,
  resolveLineIntent,
  type LineIntent,
} from "./estimate-builder-save-state.ts";

// Issue #1392: the finalize checklist rendered only server state, so a
// tick stayed invisible (and Finalize stayed blocked) until the PATCH
// plus a follow-up GET both landed — on a slow save the box looked
// unsaved and a reload was what eventually showed it checked. The
// optimistic cache write must reflect the tick immediately, per field,
// so one box's save/rollback can never disturb the other.

const base = {
  exclusionsReviewedAt: null as string | null,
  priceSourcesReviewedAt: null as string | null,
  totalPrice: 13520,
};

test("checking an attestation applies immediately without touching the other field", () => {
  const next = applyChecklistAttestation(base, "exclusionsReviewedAt", true, "2026-12-11T17:00:00.000Z");
  assert.equal(next?.exclusionsReviewedAt, "2026-12-11T17:00:00.000Z");
  assert.equal(next?.priceSourcesReviewedAt, null);
  assert.equal(next?.totalPrice, 13520);
  // The cached record is never mutated in place.
  assert.equal(base.exclusionsReviewedAt, null);
});

test("unchecking clears only its own attestation", () => {
  const both = {
    exclusionsReviewedAt: "2026-12-11T17:00:00.000Z",
    priceSourcesReviewedAt: "2026-12-11T17:01:00.000Z",
    totalPrice: 13520,
  };
  const next = applyChecklistAttestation(both, "priceSourcesReviewedAt", false, "2026-12-11T17:02:00.000Z");
  assert.equal(next?.priceSourcesReviewedAt, null);
  assert.equal(next?.exclusionsReviewedAt, "2026-12-11T17:00:00.000Z");
});

test("rollback restores the previous value for its field only", () => {
  // Both boxes ticked optimistically; the exclusions save then fails.
  // Rolling exclusions back must not clear the price-sources tick that
  // is still saving (or already saved).
  const optimistic = {
    exclusionsReviewedAt: "2026-12-11T17:00:00.000Z",
    priceSourcesReviewedAt: "2026-12-11T17:00:01.000Z",
    totalPrice: 13520,
  };
  const rolledBack = applyChecklistValue(optimistic, "exclusionsReviewedAt", null);
  assert.equal(rolledBack?.exclusionsReviewedAt, null);
  assert.equal(rolledBack?.priceSourcesReviewedAt, "2026-12-11T17:00:01.000Z");
});

test("attestation writes pass an absent estimate through untouched", () => {
  assert.equal(applyChecklistAttestation(undefined, "exclusionsReviewedAt", true, "2026-12-11T17:00:00.000Z"), undefined);
  assert.equal(applyChecklistValue(undefined, "priceSourcesReviewedAt", null), undefined);
});

// Issue #1392 (duplicate line): the catalog add minted a fresh
// sourceKey on every click, so the backend's (estimateId, sourceKey)
// idempotency could never dedupe a double-submit, and the custom add
// sent no sourceKey at all. One line intent must keep one key across
// double-clicks and retries until it succeeds; a changed payload is a
// new intent and gets a new key.

test("the same line intent reuses its idempotency key across retries", () => {
  let minted = 0;
  const create = () => `builder:key-${++minted}`;
  const fingerprint = lineIntentFingerprint(["custom", "Cabinets", 1, 11400, "Kitchen"]);
  const first = resolveLineIntent(null, fingerprint, create);
  const retry = resolveLineIntent(first, fingerprint, create);
  assert.equal(retry, first);
  assert.equal(retry.sourceKey, "builder:key-1");
  assert.equal(minted, 1);
});

test("a changed payload is a new intent with a new key", () => {
  let minted = 0;
  const create = () => `builder:key-${++minted}`;
  const first = resolveLineIntent(null, lineIntentFingerprint(["custom", "Cabinets", 1, 11400]), create);
  const changed = resolveLineIntent(first, lineIntentFingerprint(["custom", "Cabinets", 2, 11400]), create);
  assert.notEqual(changed.sourceKey, first.sourceKey);
  assert.equal(minted, 2);
});

test("after success the intent clears so an identical intentional add is a new line", () => {
  let minted = 0;
  const create = () => `builder:key-${++minted}`;
  const fingerprint = lineIntentFingerprint(["costItem", "item-1", 1]);
  const first: LineIntent | null = resolveLineIntent(null, fingerprint, create);
  // The builder clears the intent ref on success; the next identical
  // add must mint a fresh key or the backend would dedupe it away.
  const cleared: LineIntent | null = null;
  const second = resolveLineIntent(cleared, fingerprint, create);
  assert.notEqual(second.sourceKey, first.sourceKey);
});

test("fingerprints distinguish field boundaries and types", () => {
  assert.notEqual(
    lineIntentFingerprint(["custom", "Cabinets 1", 1400]),
    lineIntentFingerprint(["custom", "Cabinets", 11400]),
  );
  assert.notEqual(
    lineIntentFingerprint(["catalog", "item-1", 1, true]),
    lineIntentFingerprint(["catalog", "item-1", 1, false]),
  );
});

// A line-add/pricing refresh still in flight when a checklist save
// completes must not overwrite the confirmed timestamp with its older
// GET payload (Codex P2 on PR #1405): the refresh replaces the whole
// cache entry and cancelQueries cannot cancel its direct fetch.
test("a stale refresh payload keeps checklist fields written since it started", () => {
  const freshFromStaleGet = {
    exclusionsReviewedAt: null as string | null,
    priceSourcesReviewedAt: null as string | null,
    totalPrice: 14000,
  };
  const currentCache = {
    exclusionsReviewedAt: "2026-12-11T20:00:00.000Z" as string | null,
    priceSourcesReviewedAt: null as string | null,
    totalPrice: 13520,
  };
  const merged = mergeChecklistFieldsWrittenSince(freshFromStaleGet, currentCache, ["exclusionsReviewedAt"]);
  // Confirmed tick survives; lines/total still come from the refresh.
  assert.equal(merged.exclusionsReviewedAt, "2026-12-11T20:00:00.000Z");
  assert.equal(merged.totalPrice, 14000);
  assert.equal(merged.priceSourcesReviewedAt, null);
});

test("refresh merge is a no-op without writes since it started or a current cache", () => {
  const fresh = { ...base, totalPrice: 14000 };
  assert.equal(mergeChecklistFieldsWrittenSince(fresh, base, []), fresh);
  assert.equal(mergeChecklistFieldsWrittenSince(fresh, undefined, ["exclusionsReviewedAt"]), fresh);
});

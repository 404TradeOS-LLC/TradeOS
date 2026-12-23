import test from "node:test";
import assert from "node:assert/strict";
import { waitForChecklistAttestations } from "./checklist-attestation-poll.mjs";

// Minimal page stand-in, mirroring estimate-total-poll.test.mjs:
// evaluate returns the next scripted detail (or null for a failed
// fetch); waitForTimeout just counts sleeps.
function fakePage(details) {
  const state = { calls: 0, sleeps: 0 };
  return {
    state,
    evaluate: async () => {
      const value = details[Math.min(state.calls, details.length - 1)];
      state.calls += 1;
      return value;
    },
    waitForTimeout: async () => {
      state.sleeps += 1;
    },
  };
}

const BOTH = { exclusionsReviewedAt: "2026-12-23T08:16:00.000Z", priceSourcesReviewedAt: "2026-12-23T08:16:01.000Z" };

test("returns immediately when both attestations are already persisted", async () => {
  const page = fakePage([BOTH]);
  const detail = await waitForChecklistAttestations(page, "e1");
  assert.equal(detail, BOTH);
  assert.equal(page.state.calls, 1);
  assert.equal(page.state.sleeps, 0);
});

test("polls through the optimistic window until the second PATCH lands", async () => {
  // Run 51283767147 shape: exclusions persisted, price sources still
  // in flight while the UI already showed "Checklist complete".
  const page = fakePage([
    { exclusionsReviewedAt: null, priceSourcesReviewedAt: null },
    { exclusionsReviewedAt: BOTH.exclusionsReviewedAt, priceSourcesReviewedAt: null },
    BOTH,
  ]);
  const detail = await waitForChecklistAttestations(page, "e1");
  assert.equal(detail, BOTH);
  assert.equal(page.state.calls, 3);
});

test("tolerates failed fetches instead of throwing", async () => {
  const page = fakePage([null, BOTH]);
  const detail = await waitForChecklistAttestations(page, "e1");
  assert.equal(detail, BOTH);
});

test("stops polling after consecutive failed fetches instead of burning the full timeout", async () => {
  const page = fakePage([null]);
  const detail = await waitForChecklistAttestations(page, "e1", { timeoutMs: 30_000, intervalMs: 1 });
  assert.equal(detail, null);
  assert.equal(page.state.calls, 3, "three consecutive failures end the poll, not thirty seconds of them");
  assert.equal(page.state.sleeps, 2);
});

test("returns the last-seen detail when the timeout expires with one attestation missing", async () => {
  const partial = { exclusionsReviewedAt: BOTH.exclusionsReviewedAt, priceSourcesReviewedAt: null };
  const page = fakePage([partial]);
  const detail = await waitForChecklistAttestations(page, "e1", { timeoutMs: 50, intervalMs: 1 });
  assert.equal(detail, partial);
});

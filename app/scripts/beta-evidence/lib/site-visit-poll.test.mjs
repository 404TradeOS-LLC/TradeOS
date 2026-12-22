import test from "node:test";
import assert from "node:assert/strict";
import { waitForSiteVisitByNotes } from "./site-visit-poll.mjs";

// Scripted list endpoint: each call returns the next response (the last
// one repeats). sleep just counts, so polls run instantly.
function fakeList(responses) {
  const state = { calls: 0, sleeps: 0 };
  return {
    state,
    fetchVisits: async () => {
      const value = responses[Math.min(state.calls, responses.length - 1)];
      state.calls += 1;
      if (value instanceof Error) throw value;
      return value;
    },
    sleep: async () => {
      state.sleeps += 1;
    },
  };
}

const ok = (visits) => ({ status: 200, body: visits });
const linked = { id: "visit-1", jobId: "job-1", notes: "linked notes" };

test("returns immediately when the visit is already persisted", async () => {
  const list = fakeList([ok([linked])]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", { sleep: list.sleep });
  assert.equal(result.visit, linked);
  assert.equal(result.status, 200);
  assert.equal(result.attempts, 1);
  assert.equal(list.state.sleeps, 0);
});

test("polls through the pre-save list until the create lands (run 50987591947 race)", async () => {
  const list = fakeList([ok([]), ok([]), ok([linked])]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", { sleep: list.sleep });
  assert.equal(result.visit, linked);
  assert.equal(result.attempts, 3);
});

test("ignores visits whose notes do not match exactly", async () => {
  const other = { id: "visit-2", jobId: null, notes: "someone else's notes" };
  const list = fakeList([ok([other]), ok([other, linked])]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", { sleep: list.sleep });
  assert.equal(result.visit, linked);
  assert.equal(result.visitCount, 2);
});

test("returns the last-seen list when the visit never appears", async () => {
  const list = fakeList([ok([])]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", {
    timeoutMs: 30,
    intervalMs: 1,
    sleep: list.sleep,
  });
  assert.equal(result.visit, null);
  assert.equal(result.status, 200);
  assert.equal(result.visitCount, 0);
  assert.ok(result.attempts >= 1);
});

test("stops after consecutive list failures instead of burning the full timeout", async () => {
  const list = fakeList([{ status: 500, body: null }]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", {
    timeoutMs: 60_000,
    intervalMs: 1,
    sleep: list.sleep,
  });
  assert.equal(result.visit, null);
  assert.equal(result.status, 500);
  assert.equal(result.attempts, 3, "three consecutive failures end the poll, not sixty seconds of them");
});

test("tolerates a thrown fetch and intermittent failures", async () => {
  const list = fakeList([new Error("network blip"), { status: 503, body: null }, ok([linked])]);
  const result = await waitForSiteVisitByNotes(list.fetchVisits, "linked notes", { sleep: list.sleep });
  assert.equal(result.visit, linked);
  assert.equal(result.attempts, 3);
});

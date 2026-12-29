import assert from "node:assert/strict";
import test from "node:test";
import {
  ESTIMATE_LIST_TABS,
  estimateTabCountLabel,
  estimateTabQueueParams,
  parseEstimateListTab,
} from "./estimates-list-model.ts";

// Canonical vocabulary: estimateStatuses in app/domain/contracts.ts.
// Pinned here so adding a status upstream without a tab home fails
// this test instead of silently dropping estimates from the list
// (the Dec 27 audit defect: sent/approved unreachable).
const CANONICAL_ESTIMATE_STATUSES = [
  "draft",
  "ready",
  "sent",
  "viewed",
  "approved",
  "declined",
  "expired",
  "superseded",
];

test("every canonical status is covered by exactly one filter tab", () => {
  const covered = ESTIMATE_LIST_TABS.filter((tab) => tab.id !== "all").flatMap(
    (tab) => tab.statuses,
  );
  assert.deepEqual([...covered].sort(), [...CANONICAL_ESTIMATE_STATUSES].sort());
  assert.equal(new Set(covered).size, covered.length, "no status in two tabs");
});

test("default tab is All with no status filter, so sent/approved show on landing", () => {
  assert.equal(parseEstimateListTab(undefined), "all");
  assert.equal(parseEstimateListTab("bogus"), "all");
  assert.equal(parseEstimateListTab(["sent", "all"]), "sent");
  assert.deepEqual(estimateTabQueueParams("all"), {});
});

test("tab queue params map to the queue backend status filter", () => {
  assert.deepEqual(estimateTabQueueParams("open"), { status: "draft,ready" });
  assert.deepEqual(estimateTabQueueParams("sent"), { status: "sent,viewed" });
  assert.deepEqual(estimateTabQueueParams("approved"), { status: "approved" });
  assert.deepEqual(estimateTabQueueParams("closed"), {
    status: "declined,expired,superseded",
  });
});

test("count labels name the active filter and pluralize", () => {
  assert.equal(estimateTabCountLabel("all", 1), "1 estimate");
  assert.equal(estimateTabCountLabel("all", 4), "4 estimates");
  assert.equal(estimateTabCountLabel("open", 2), "2 draft or ready estimates");
  assert.equal(estimateTabCountLabel("sent", 1), "1 sent estimate");
  assert.equal(estimateTabCountLabel("approved", 3), "3 approved estimates");
  assert.equal(estimateTabCountLabel("closed", 0), "0 closed estimates");
});

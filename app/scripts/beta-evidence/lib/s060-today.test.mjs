import assert from "node:assert/strict";
import test from "node:test";
import { needsYouSeededDelta, orgDateKey, shiftDateKey, statDeltaIsTruthful, statIsTruthful } from "./s060-today.mjs";

test("orgDateKey uses the organization calendar day, not UTC", () => {
  // 2026-12-22T04:30Z is still 2026-12-21 in America/Indianapolis (EST).
  const instant = Date.parse("2026-12-22T04:30:00.000Z");
  assert.equal(orgDateKey(instant, "America/Indianapolis"), "2026-12-21");
  assert.equal(orgDateKey(instant, "UTC"), "2026-12-22");
});

test("shiftDateKey crosses month and year boundaries", () => {
  assert.equal(shiftDateKey("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDateKey("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDateKey("2026-03-01", -1), "2026-02-28");
});

test("statIsTruthful accepts exact counts and noticed unavailable markers only", () => {
  assert.equal(statIsTruthful("7", 7, false), true);
  assert.equal(statIsTruthful("6", 7, false), false);
  assert.equal(statIsTruthful("—", 7, true), true);
  assert.equal(statIsTruthful("—", 7, false), false);
  assert.equal(statIsTruthful("0", 7, true), false);
});

test("needsYouSeededDelta counts the today job once its start has passed", () => {
  const start = Date.parse("2026-12-22T05:00:00.000Z");
  assert.equal(needsYouSeededDelta(start, start - 1), 3);
  assert.equal(needsYouSeededDelta(start, start), 3);
  assert.equal(needsYouSeededDelta(start, start + 1), 4);
});

test("statDeltaIsTruthful requires the exact seeded delta or a noticed marker", () => {
  assert.equal(statDeltaIsTruthful("10", "13", 3, false), true);
  assert.equal(statDeltaIsTruthful("10", "12", 3, false), false);
  assert.equal(statDeltaIsTruthful("10", "—", 3, true), true);
  assert.equal(statDeltaIsTruthful("10", "—", 3, false), false);
  assert.equal(statDeltaIsTruthful("—", "13", 3, true), false);
});

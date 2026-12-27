import assert from "node:assert/strict";
import test from "node:test";
import { CUSTOM_UNIT_SUGGESTIONS, isHourlyUnitOfMeasure } from "./estimate-units.ts";

// Regression: the org default labor rate is a per-hour rate, so it may
// only price hourly lines. A non-hourly labor line (SF, DAY, EA, …) needs
// an explicit per-unit cost — applying $40/hr as $40/SF would silently
// invent a price with no production-rate basis (Codex P2, PR #1370).

test("hourly spellings the repo uses are hourly", () => {
  for (const unit of ["HR", "hr", "Hr", "hour", "HOUR", "hours", "Hours", "  hr  "]) {
    assert.equal(isHourlyUnitOfMeasure(unit), true, unit);
  }
});

test("non-hourly units are not hourly", () => {
  for (const unit of ["SF", "DAY", "day", "EA", "each", "GAL", "LF", "HRS", ""]) {
    assert.equal(isHourlyUnitOfMeasure(unit), false, unit || "(empty)");
  }
});

test("D2 unit suggestions are canonical, unique, and include EA/HR", () => {
  assert.equal(new Set(CUSTOM_UNIT_SUGGESTIONS).size, CUSTOM_UNIT_SUGGESTIONS.length);
  assert.ok(CUSTOM_UNIT_SUGGESTIONS.includes("EA"));
  assert.ok(CUSTOM_UNIT_SUGGESTIONS.includes("HR"));
});

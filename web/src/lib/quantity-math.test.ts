import assert from "node:assert/strict";
import test from "node:test";
import { computeQuantityMath } from "./quantity-math.ts";

test("shows base, waste, rounding, and total", () => {
  const math = computeQuantityMath(18, "SQ");
  assert.deepEqual(math.steps, [
    "Base quantity: 18 SQ",
    "Waste/overage 10%: +1.8 SQ → 19.8 SQ",
    "Round up to whole 1 SQ: 20 SQ total",
  ]);
  assert.equal(math.totalQuantity, 20);
});

test("recalculates when a swap changes the unit", () => {
  const before = computeQuantityMath(18, "SQ");
  const after = computeQuantityMath(before.baseQuantity, "HR");
  assert.equal(after.wastePercent, 0);
  assert.equal(after.totalQuantity, 18);
  assert.notDeepEqual(after.steps, before.steps);
});

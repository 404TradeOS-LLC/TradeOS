import assert from "node:assert/strict";
import test from "node:test";
import { D2_LABEL, ENABLEMENT_LEGS, validateLegs } from "./athena-enablement-legs.mjs";

test("manifest covers Q1-Q4 + formula with preconditions, steps, pass bars", () => {
  assert.deepEqual(validateLegs(), []);
  assert.deepEqual(
    ENABLEMENT_LEGS.map((l) => l.queue),
    ["Q1", "Q2", "Q3", "Q4", "formula"],
  );
});

test("hard gates are stated, never auto-passed", () => {
  const text = JSON.stringify(ENABLEMENT_LEGS);
  assert.ok(text.includes(D2_LABEL));
  assert.ok(text.includes("BOTH flags together")); // Q2 production flip
  assert.ok(text.includes("default OFF")); // Q3 per-org opt-in
  assert.ok(text.includes("Billy watching")); // signed-in proofs
  for (const leg of ENABLEMENT_LEGS) assert.ok(/Billy|his word/.test(leg.billy), leg.id);
});

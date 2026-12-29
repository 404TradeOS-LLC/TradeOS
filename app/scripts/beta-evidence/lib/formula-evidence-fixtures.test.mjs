import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  FORMULA_BANNER_MARKERS,
  FORMULA_FIXTURES,
  FORMULA_SCENARIOS,
  confirmedPrompt,
  familyFixtures,
} from "./formula-evidence-fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const definitions = fs.readFileSync(
  path.join(here, "../../../modules/formula-registry/definitions.ts"),
  "utf8",
);
const types = fs.readFileSync(
  path.join(here, "../../../modules/formula-registry/types.ts"),
  "utf8",
);

test("fixtures mirror all 31 approved definitions (id, trade, expected)", () => {
  assert.equal(FORMULA_FIXTURES.length, 31);
  assert.equal(new Set(FORMULA_FIXTURES.map((f) => f.formulaId)).size, 31);
  for (const f of FORMULA_FIXTURES) {
    assert.ok(definitions.includes(`id: "${f.formulaId}"`), f.formulaId);
    assert.ok(definitions.includes(`expected: ${f.expected}`), `${f.formulaId} expected drift`);
    for (const [k, v] of Object.entries(f.inputs)) {
      assert.ok(f.inputUnits[k], `${f.formulaId}.${k} unit`);
      assert.ok(Number.isFinite(v));
    }
  }
});

test("banner markers are verbatim substrings of the registry banner", () => {
  const banner = types.replace(/"\s*\+\s*"/g, "");
  for (const marker of FORMULA_BANNER_MARKERS) assert.ok(banner.includes(marker), marker);
});

test("one computed leg per trade family; scenarios cover ask-first/guard/sizing/money", () => {
  const families = familyFixtures();
  assert.equal(new Set(families.map((f) => f.trade)).size, families.length);
  assert.ok(families.length >= 12);
  assert.deepEqual(
    [...new Set(FORMULA_SCENARIOS.map((s) => s.kind))].sort(),
    ["ask-first", "computed", "guard", "sizing-refusal"],
  );
  const money = FORMULA_FIXTURES.find((f) => f.formulaId === "markup-sell");
  assert.match(confirmedPrompt(money), /I confirm these exact inputs/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const panel = readFileSync(join(here, "project-takeoff-panel.tsx"), "utf8");
const page = readFileSync(join(here, "../../app/(app)/projects/[id]/page.tsx"), "utf8");

test("S065 takeoff panel is mounted on the project overview with write gating", () => {
  assert.match(page, /ProjectTakeoffPanel/);
  assert.match(page, /activeTab === "overview"/);
  assert.match(page, /canWrite=\{canEditProject\}/);
});

test("takeoff journey is review-then-apply through the takeoff API", () => {
  assert.match(panel, /\/projects\/\$\{projectId\}\/takeoffs/);
  assert.match(panel, /Mark reviewed/);
  assert.match(panel, /Apply to estimate/);
  assert.match(panel, /\/apply/);
  assert.match(panel, /Edit \(new revision\)/);
  // Quantities are server-calculated; the panel shows the stored formula
  // and never computes a quantity it sends to the estimate.
  assert.match(panel, /line\.formula/);
  assert.doesNotMatch(panel, /quantity:\s*Number\(draft/);
});

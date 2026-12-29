import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * Lane F stack 3 — one Athena pipeline. The builder aside used to call
 * the legacy POST /ai-suggestions path and add lines one at a time
 * (including $0 scope lines) beside the structured Athena Estimate
 * Review. It is now a launcher/status surface only; the structured
 * ai-estimator/draft + reviewed ai-estimator/apply workspace is the
 * single pipeline, so D2 labelling and review-first apply live in one
 * place. Scope-line drafting itself remains covered by the structured
 * path tests (ai-estimate-assist-scope-lines.test.ts, backend
 * ai-estimate-assist.scope-lines.test.ts).
 */

async function readPanel(): Promise<string> {
  return readFile(new URL("./contextual-athena-panel.tsx", import.meta.url), "utf8");
}

test("builder Athena panel generates and adds nothing itself", async () => {
  const panel = await readPanel();
  assert.ok(!panel.includes("clientFetch"), "panel must not call the API");
  assert.ok(!panel.includes("estimates/${estimateId}/ai-suggestions"), "legacy suggestions call must be gone");
  assert.ok(!panel.includes("unitCost: 0"), "no $0 scope-line adds from the builder");
  assert.ok(!panel.includes("Add to estimate"), "no one-at-a-time adder");
});

test("builder Athena panel launches the single structured review", async () => {
  const panel = await readPanel();
  assert.ok(panel.includes("Athena Estimate Review"));
  assert.ok(panel.includes("onOpenFullReview"), "builder saves scope, then opens review");
  assert.ok(panel.includes("/assist"), "direct link fallback to the review workspace");
  assert.ok(panel.includes("accept, edit, or reject"), "review-first copy retained");
});

test("D2 unverified-pricing labelling is stated, not weakened", async () => {
  const panel = await readPanel();
  assert.ok(panel.includes("unverified — reference data"));
  assert.ok(panel.includes("confirm before quoting"));
  assert.ok(panel.includes("without your explicit accept"));
});

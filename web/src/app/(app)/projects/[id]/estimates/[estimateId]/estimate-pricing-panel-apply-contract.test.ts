import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

function pricingPanel(builder: string): string {
  const start = builder.indexOf("function PricingPanel(");
  assert.notEqual(start, -1, "PricingPanel must exist");
  return builder.slice(start);
}

// Regression coverage for the PricingPanel Apply cache residual: the
// Dec 11 markup-prompt repair (PR #1400) reconciled its confirmed
// pricing-mode response into the cached estimate detail before
// refreshing, but the PricingPanel's own Apply discarded its response
// and relied on the follow-up detail GET alone — a slow, stale, or
// failed refresh left the pre-apply total on screen until a reload.

test("PricingPanel Apply reconciles the confirmed response into the cache before refreshing", async () => {
  const builder = await readSource("./builder.tsx");
  const panel = pricingPanel(builder);

  // The Apply mutation keeps the typed pricing response instead of
  // discarding it.
  assert.match(
    panel,
    /return clientFetch<Estimate>\(`\/estimates\/\$\{estimateId\}\/pricing-mode`, \{/,
  );
  assert.doesNotMatch(panel, /onSuccess: \(_data,/);

  // On success the confirmed response is merged into the cached
  // estimate detail (the record every total renders from) before
  // onUpdated triggers the refresh, so the applied price is visible
  // without waiting on — or reloading after — the detail GET.
  const applySuccess = panel.slice(
    panel.indexOf('onUpdated("Pricing mode applied"') - 600,
    panel.indexOf('onUpdated("Pricing mode applied"'),
  );
  assert.match(
    applySuccess,
    /queryClient\.setQueryData<EstimateDetail>\(\["estimate", estimateId\], \(current\) =>\s*reconcileEstimatePricingResponse\(current, updated\),\s*\);/,
  );

  // The overhead/tax save reprices the same way and reconciles too.
  assert.match(
    panel,
    /return clientFetch<Estimate>\(`\/estimates\/\$\{estimateId\}`, \{ method: "PATCH"/,
  );
  const settingsSuccess = panel.slice(
    panel.indexOf('onUpdated("Overhead / tax saved"') - 600,
    panel.indexOf('onUpdated("Overhead / tax saved"'),
  );
  assert.match(
    settingsSuccess,
    /queryClient\.setQueryData<EstimateDetail>\(\["estimate", estimateId\], \(current\) =>\s*reconcileEstimatePricingResponse\(current, updated\),\s*\);/,
  );
});

test("markup prompt Apply and PricingPanel share the same reconciliation", async () => {
  const builder = await readSource("./builder.tsx");

  // One helper for every confirmed pricing response: prompt Apply,
  // PricingPanel Apply, and overhead/tax save.
  assert.equal(
    builder.match(/reconcileEstimatePricingResponse\(current, updated\)/g)?.length,
    3,
  );
  // The refresh still runs after reconciliation on every path; the
  // cache merge is a bridge, not a replacement for the detail GET.
  assert.match(builder, /invalidate\("Markup applied", context\?\.previousTotalMinor\);/);
  assert.match(builder, /onUpdated\("Pricing mode applied", context\?\.previousTotalMinor\);/);
  assert.match(builder, /onUpdated\("Overhead \/ tax saved", context\?\.previousTotalMinor\);/);
});
